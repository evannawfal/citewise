import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import type { ChatAttachment } from "@/db/schema";
import { renderMarkdown } from "@/lib/markdown";
import { KIND_LABEL } from "@/lib/labels";
import { Tag, fmtDate } from "@/components/ui";
import { AutoRefresh, SubmitButton } from "@/components/client";
import { Composer, SmallChart } from "@/components/widgets";
import { Flash } from "@/components/flash";
import { chatApproval, chatDelete, chatSend, chatStop, chatSuggestionToPlan } from "../../actions-chat";
import { ThreadList } from "../threads";

export const metadata = { title: "Chat" };

// Tool names read as plain verbs in the transcript
const verb = (name: string) => name.replace(/_/g, " ").replace(/^get /, "read ").replace(/^list /, "list ");

export default async function Thread({ params, searchParams }: { params: Promise<{ projectId: string; threadId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId, threadId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const [t] = await db.select().from(s.chatThreads).where(and(eq(s.chatThreads.id, threadId), eq(s.chatThreads.workspaceId, session.workspaceId)));
  if (!t) notFound();
  const msgs = await db.select().from(s.chatMessages).where(eq(s.chatMessages.threadId, threadId)).orderBy(asc(s.chatMessages.createdAt));
  const approvals = new Map((await db.select().from(s.chatApprovals).where(eq(s.chatApprovals.threadId, threadId))).map((a) => [a.id, a]));
  const running = t.status === "running" || t.status === "stopping";
  const spent = msgs.reduce((n, m) => n + m.credits, 0);

  // Group each run of tool calls under the reply that follows it
  type Block = { kind: "user"; m: (typeof msgs)[number] } | { kind: "work"; steps: (typeof msgs)[number][] } | { kind: "reply"; m: (typeof msgs)[number] };
  const blocks: Block[] = [];
  for (const m of msgs) {
    if (m.role === "user") blocks.push({ kind: "user", m });
    else if (m.role === "tool" || (m.role === "assistant" && Array.isArray(m.toolInput) && (m.toolInput as unknown[]).length)) {
      const last = blocks[blocks.length - 1];
      if (last?.kind === "work") last.steps.push(m);
      else blocks.push({ kind: "work", steps: [m] });
    } else blocks.push({ kind: "reply", m });
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[240px_minmax(0,1fr)] gap-6">
      <AutoRefresh active={running} everyMs={2500} />
      <aside className="hidden lg:block">
        <ThreadList workspaceId={session.workspaceId} projectId={projectId} current={threadId} />
      </aside>
      <div className="max-w-[820px] w-full min-w-0">
        <Flash sp={sp} />
        <div className="flex items-start justify-between gap-4 mb-6">
          <div className="min-w-0">
            <h1 className="text-[20px] leading-[26px] font-medium">{t.title}</h1>
            <p className="text-[12px] text-ink-3 mt-1">
              Started {fmtDate(t.createdAt, true)}
              {t.source !== "web" ? `, from ${t.source}` : ""}. <span className="font-mono tnum">{spent}</span> credits so far.
            </p>
          </div>
          <form action={chatDelete.bind(null, projectId, threadId)}>
            <SubmitButton size="sm" variant="ghost" confirm="Delete this conversation?">
              Delete
            </SubmitButton>
          </form>
        </div>

        <ol className="grid gap-5">
          {blocks.map((b, i) =>
            b.kind === "user" ? (
              /^(Approved|Declined) in Citewise/.test(b.m.content) ? (
                <li key={b.m.id} className="justify-self-end max-w-[85%] text-[12px] text-ink-3">
                  {b.m.content.split("\n\n<tool_output")[0]}
                </li>
              ) : (
                <li key={b.m.id} className="justify-self-end max-w-[85%] bg-raised border border-line rounded-[8px] px-4 py-2.5 text-[14px] leading-[22px] whitespace-pre-wrap">
                  {b.m.content}
                </li>
              )
            ) : b.kind === "work" ? (
              <li key={`w${i}`}>
                <details className="group text-[12px] text-ink-2">
                  <summary className="cursor-pointer list-none inline-flex items-center gap-2 select-none hover:text-ink">
                    <span className="font-mono text-ink-3">{b.steps.filter((x) => x.role === "tool").length} steps</span>
                    <span className="truncate max-w-[60ch]">
                      {b.steps
                        .filter((x) => x.role === "tool")
                        .map((x) => verb(x.toolName ?? ""))
                        .join(", ")}
                    </span>
                  </summary>
                  <ol className="mt-2 grid gap-2 border-l border-line pl-4">
                    {b.steps.map((x) =>
                      x.role === "assistant" ? (
                        x.content ? (
                          <li key={x.id} className="text-ink-2">
                            {x.content}
                          </li>
                        ) : null
                      ) : (
                        <li key={x.id}>
                          <p className={x.isError ? "text-neg" : "text-ink"}>
                            {verb(x.toolName ?? "")}
                            {x.credits ? <span className="text-ink-3 font-mono"> {x.credits} cr</span> : null}
                          </p>
                          <pre className="mt-1 font-mono text-[11px] leading-[16px] bg-raised p-2 rounded-[4px] overflow-x-auto max-h-[220px] whitespace-pre-wrap break-all">{x.content.slice(0, 3000)}</pre>
                        </li>
                      ),
                    )}
                  </ol>
                </details>
              </li>
            ) : (
              <li key={b.m.id} className="grid gap-3">
                <div className={`md text-[14px] ${b.m.isError ? "text-neg" : ""}`} dangerouslySetInnerHTML={{ __html: renderMarkdown(b.m.content) }} />
                <Attachments atts={b.m.attachments} projectId={projectId} messageId={b.m.id} threadId={threadId} approvals={approvals} />
              </li>
            ),
          )}
          {running && (
            <li className="flex items-center justify-between gap-3 text-[13px] text-ink-2">
              <span className="inline-flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-accent animate-pulse" aria-hidden />
                {t.status === "stopping" ? "Stopping after the current step" : "Working"}
              </span>
              {t.status === "running" && (
                <form action={chatStop.bind(null, projectId, threadId)}>
                  <SubmitButton size="sm">Stop</SubmitButton>
                </form>
              )}
            </li>
          )}
          {t.status === "failed" && t.error && <li className="text-[13px] text-neg">Stopped with an error: {t.error}</li>}
        </ol>

        <form action={chatSend.bind(null, projectId, threadId)} className="grid gap-2 mt-8 sticky bottom-4 bg-page/95 rounded-[8px]">
          <Composer name="text" disabled={running} placeholder={running ? "Wait for the reply, or stop it" : "Reply"} rows={3} />
          <div className="flex justify-end">
            <SubmitButton variant="primary" disabled={running} pendingText="Sending">
              Send
            </SubmitButton>
          </div>
        </form>
      </div>
    </div>
  );
}

type Approval = typeof s.chatApprovals.$inferSelect;

const DECIDED: Record<Approval["status"], string> = { pending: "", approved: "Approved, running", declined: "Declined", done: "Approved and done", failed: "Approved, but it failed" };

function Attachments({ atts, projectId, messageId, threadId, approvals }: { atts: ChatAttachment[]; projectId: string; messageId: string; threadId: string; approvals: Map<string, Approval> }) {
  if (!atts.length) return null;
  return (
    <div className="grid gap-3">
      {atts.map((a, i) => {
        if (a.kind === "approval") {
          const ap = approvals.get(a.approvalId);
          if (!ap) return null;
          return (
            <div key={i} className="grid gap-2 border border-line-strong rounded-[7px] px-3 py-2.5 bg-card">
              <p className="text-[13px]">
                <span className="font-medium">Needs your approval.</span> {a.summary}
              </p>
              {ap.status === "pending" ? (
                <div className="flex gap-2">
                  <form action={chatApproval.bind(null, projectId, threadId, a.approvalId, true)}>
                    <SubmitButton size="sm" variant="primary" pendingText="Running">
                      Approve
                    </SubmitButton>
                  </form>
                  <form action={chatApproval.bind(null, projectId, threadId, a.approvalId, false)}>
                    <SubmitButton size="sm" variant="ghost">
                      Decline
                    </SubmitButton>
                  </form>
                </div>
              ) : (
                <p className={ap.status === "failed" ? "text-[12px] text-neg" : "text-[12px] text-ink-3"}>{DECIDED[ap.status]}</p>
              )}
            </div>
          );
        }
        if (a.kind === "chart") return <SmallChart key={i} title={a.title} chartType={a.chartType} data={a.data} xKey={a.xKey} series={a.series} />;
        if (a.kind === "file")
          return (
            <a key={i} href={`/api/files/${a.fileId}`} className="justify-self-start inline-flex items-center gap-2 h-8 px-3 rounded-[6px] border border-line-strong bg-card hover:bg-raised text-[13px]">
              Download {a.name}
            </a>
          );
        if (a.kind === "action")
          return (
            <Link key={i} href={`/p/${projectId}/plan/${a.actionId}`} className="text-[13px] underline underline-offset-2">
              {a.title}
            </Link>
          );
        if (a.kind === "evidence")
          return (
            <p key={i} className="text-[12px] text-ink-3">
              Evidence:{" "}
              {a.answers.map((x, j) => (
                <span key={x.answerId}>
                  {j > 0 && ", "}
                  <Link href={`/p/${projectId}/answers/${x.answerId}`} className="font-mono hover:text-ink">
                    {x.label}
                  </Link>
                </span>
              ))}
            </p>
          );
        if (a.kind === "suggestion")
          return (
            <div key={i} className="flex flex-wrap items-center justify-between gap-3 border border-line rounded-[7px] px-3 py-2.5 bg-card">
              <div className="min-w-0">
                <p className="text-[13px] font-medium">{a.title}</p>
                <p className="text-[12px] text-ink-2 mt-0.5">
                  <Tag>{KIND_LABEL[a.actionKind]}</Tag> {a.why}
                </p>
              </div>
              {a.addedActionId ? (
                <Link href={`/p/${projectId}/plan/${a.addedActionId}`} className="text-[12px] text-ink-2 underline underline-offset-2">
                  On the plan
                </Link>
              ) : (
                <form action={chatSuggestionToPlan.bind(null, projectId, messageId, i)}>
                  <SubmitButton size="sm">Add to plan</SubmitButton>
                </form>
              )}
            </div>
          );
        return null;
      })}
    </div>
  );
}
