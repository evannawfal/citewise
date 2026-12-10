import Link from "next/link";
import { and, eq, inArray, ne } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { researchState } from "@/lib/research";
import { llmAvailable } from "@/lib/llm";
import { buildAgentPrompt } from "@/lib/actions/agent-prompt";
import { githubDestination } from "@/lib/actions/execute";
import { measureActions } from "@/lib/actions/measure";
import { Empty, PageHeader, Panel, Status, Tag, fmtAgo, cx } from "@/components/ui";
import { AutoRefresh, CopyButton, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { KIND_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/labels";
import { executeActionAction, researchAgainAction } from "../actions";

export const metadata = { title: "Plan" };


export default async function Plan({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { project } = await requireProject(projectId);
  const db = await getDb();
  const showClosed = sp.status === "closed";
  const [all, rs, [brand], gh] = await Promise.all([
    db.select().from(s.actions).where(and(eq(s.actions.projectId, projectId), ne(s.actions.status, "superseded"))).orderBy(s.actions.rank),
    researchState(projectId),
    db.select().from(s.brands).where(eq(s.brands.projectId, projectId)),
    githubDestination(projectId),
  ]);
  const open = all.filter((a) => (showClosed ? ["dismissed", "verified"].includes(a.status) : !["dismissed", "verified"].includes(a.status))).filter((a) => !sp.topic || a.topic === sp.topic);
  const counts = Object.fromEntries(Object.keys(KIND_LABEL).map((k) => [k, open.filter((a) => a.kind === k).length]));
  const rows = open.filter((a) => !sp.kind || a.kind === sp.kind);
  const promptIds = [...new Set(rows.flatMap((a) => a.promptIds))];
  const prompts = promptIds.length
    ? await db.select({ id: s.prompts.id, text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(inArray(s.prompts.id, promptIds))
    : [];
  const measures = await measureActions(projectId, rows);
  const base = `/p/${projectId}/plan`;
  const running = !!rs.running;
  const report = rs.lastSucceeded?.report;
  const chip = (k: string | null, label: string, n: number) => {
    const q = new URLSearchParams();
    if (k) q.set("kind", k);
    if (sp.status) q.set("status", sp.status);
    if (sp.topic) q.set("topic", sp.topic);
    const on = (sp.kind ?? null) === k;
    return (
      <Link key={label} href={`${base}${q.size ? `?${q}` : ""}`} className={cx("h-7 px-2.5 rounded-[5px] text-[12px] inline-flex items-center gap-1.5 border", on ? "bg-card border-line-strong text-ink font-medium" : "border-transparent text-ink-2 hover:bg-raised")}>
        {label} <span className="font-mono text-ink-3 tnum">{n}</span>
      </Link>
    );
  };

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={running} />
      <PageHeader
        title="Plan"
        sub="Every finding becomes a ranked piece of work, linked to the answers and pages behind it. Nothing is published or merged without a person."
        actions={
          <form action={researchAgainAction.bind(null, projectId)}>
            <SubmitButton disabled={!rs.canRun} title={!rs.hasScan ? "Needs one finished scan" : running ? "Research is running" : undefined} pendingText="Starting">
              {running ? "Research running" : rs.cost ? `Research again, ${rs.cost} credits` : "Run research"}
            </SubmitButton>
          </form>
        }
      />

      {sp.topic && (
        <p className="mb-3 text-[13px] text-ink-2">
          Work for the topic {sp.topic}.{" "}
          <Link href={`${base}${sp.status ? `?status=${sp.status}` : ""}`} className="underline underline-offset-2">
            Show all topics
          </Link>
        </p>
      )}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1">
          {chip(null, "All", open.length)}
          {Object.entries(KIND_LABEL).map(([k, l]) => chip(k, l, counts[k]))}
        </div>
        <Link href={showClosed ? base : `${base}?status=closed`} className="text-[12px] text-ink-2 hover:text-ink">
          {showClosed ? "Show open work" : "Show verified and dismissed"}
        </Link>
      </div>

      {running && (
        <Panel className="mb-4">
          <p className="text-[13px]">
            <span className="font-medium">Research is running:</span> {rs.running!.stage}. It reads the answers, opens the pages AI cites and ranks the work, in about ten minutes.
          </p>
        </Panel>
      )}
      {rs.last?.status === "failed" && !running && (
        <Panel className="mb-4">
          <p className="text-[13px] text-neg">The last research run failed: {rs.last.error}. Credits held for it were not charged.</p>
        </Panel>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_300px] gap-4 items-start">
        <Panel pad={false}>
          {rows.length ? (
            <ul className="divide-y divide-line">
              {rows.map((a) => {
                const ap = buildAgentPrompt(a, {
                  brandName: brand.name,
                  domain: project.domain,
                  positioning: brand.positioning,
                  tone: brand.tone,
                  facts: brand.facts,
                  prompts: prompts.filter((p) => a.promptIds.includes(p.id)).map((p) => p.text),
                  repoHint: gh ? `${gh.dest.owner}/${gh.dest.repo}` : null,
                });
                const asked = prompts.find((p) => a.promptIds.includes(p.id))?.text;
                const m = measures.get(a.id);
                return (
                  <li key={a.id} className="px-4 py-3 grid md:grid-cols-[32px_1fr_auto] gap-x-3 gap-y-2 items-start hover:bg-[#fafaf7] transition-colors">
                    <span className="font-mono text-[12px] text-ink-3 tnum pt-0.5">{a.rank}</span>
                    <div className="min-w-0">
                      <Link href={`${base}/${a.id}`} className="text-[14px] hover:underline underline-offset-4">
                        {a.title}
                      </Link>
                      <p className="text-[12px] text-ink-2 mt-0.5 line-clamp-2">{a.why}</p>
                      {asked && <p className="text-[12px] text-ink-3 mt-0.5 line-clamp-1">Buyer question: {asked}</p>}
                      {m && m.after.n > 0 && (
                        <p className="text-[12px] text-ink-2 mt-0.5 tnum">
                          {m.comparable ? `Named in ${m.before.named} of ${m.before.n} answers before, ${m.after.named} of ${m.after.n} after` : "Too few answers yet to compare before and after"}
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <Tag>{KIND_LABEL[a.kind]}</Tag>
                        <span className={cx("text-[12px]", a.impact === "high" ? "text-ink" : "text-ink-3")}>{a.impact[0].toUpperCase() + a.impact.slice(1)} impact</span>
                        <span className="text-[12px] text-ink-3">{a.effort} effort</span>
                        <Status tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Status>
                        {a.threadState && <span className="text-[12px] text-ink-3">Thread {a.threadState === "open" ? "open" : a.threadState === "answered" ? "already answered by your team" : "closed"}</span>}
                        {a.owner && <span className="text-[12px] text-ink-3">Owner {a.owner}</span>}
                        {a.rankOverride && <span className="text-[12px] text-ink-3">Rank set by hand</span>}
                      </div>
                    </div>
                    <div className="flex gap-2 md:justify-end">
                      {a.status === "suggested" && (
                        <>
                          <form action={executeActionAction.bind(null, projectId, a.id, "agent")}>
                            <SubmitButton size="sm" disabled={!llmAvailable()} title={llmAvailable() ? undefined : "Needs an analysis model"} pendingText="Starting">
                              Have Citewise do it
                            </SubmitButton>
                          </form>
                          <CopyButton size="sm" variant="ghost" text={ap} label="Copy prompt" />
                        </>
                      )}
                      {a.status !== "suggested" && (
                        <Link href={`${base}/${a.id}`} className="h-7 px-2.5 rounded-[6px] border border-line-strong bg-card text-[12px] font-medium inline-flex items-center hover:bg-raised">
                          {a.status === "in_progress" ? "View work" : a.status === "verified" || a.status === "unverified" || a.status === "done" ? "See results" : "Open"}
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty
              title={all.length ? "Nothing here" : rs.hasScan ? "No plan yet" : "Waiting for the first scan"}
              body={all.length ? "No actions match this filter." : rs.hasScan ? "Run research to turn the stored answers into ranked work." : "Research starts by itself once the first scan finishes."}
            />
          )}
        </Panel>
        <div className="grid gap-4">
          <Panel title="Last research" meta={rs.lastSucceeded?.finishedAt ? fmtAgo(rs.lastSucceeded.finishedAt) : "Not run yet"}>
            {report ? (
              <div className="grid gap-3 text-[13px]">
                <p className="text-ink-2">
                  Read <span className="tnum text-ink">{report.answersRead}</span> answers and proposed <span className="tnum text-ink">{report.actionsProposed}</span> actions.
                </p>
                <ul className="grid gap-1 text-[12px] text-ink-3">
                  {report.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
                <Link href={`/p/${projectId}/research`} className="text-[12px] text-ink-2 underline underline-offset-2 hover:text-ink">
                  What each research agent found
                </Link>
                {project.focus && <p className="text-[12px] text-ink-2">Focus: {project.focus}</p>}
              </div>
            ) : (
              <p className="text-[13px] text-ink-2">Research reads every answer, follows the citations, audits your site and writes this plan.</p>
            )}
          </Panel>
          <Panel title="Doing the work">
            <ul className="grid gap-2 text-[12px] text-ink-2">
              <li>
                <span className="text-ink">Have Citewise do it</span> drafts the page, prepares the code change or writes the pitch. Credits are charged only when work is saved.
              </li>
              <li>
                <span className="text-ink">Copy prompt</span> hands the task to Claude, Cursor or ChatGPT, with a link that reports it done.
              </li>
              <li>
                <span className="text-ink">Send to the agent</span> on the action page has the Citewise agent work through it in a chat you can follow and stop.
              </li>
              <li>
                <span className="text-ink">Mark done</span> on the action page checks the page once, then later scans show what changed.
              </li>
            </ul>
            {!gh && (
              <Link href={`/p/${projectId}/integrations`} className="mt-3 inline-block text-[12px] text-ink-2 underline underline-offset-2 hover:text-ink">
                Connect GitHub for pull requests
              </Link>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
