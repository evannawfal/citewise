import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { llmAvailable } from "@/lib/llm";
import { renderMarkdown } from "@/lib/markdown";
import { CREDIT_COSTS } from "@/lib/plans";
import { KIND_LABEL } from "@/lib/labels";
import { PageHeader, Panel, Tag, textareaClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { askAction, askToPlanAction } from "../actions";

export const metadata = { title: "Ask" };

export default async function Ask({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  await requireProject(projectId);
  const db = await getDb();
  const [msgs, [brand], comps, planned] = await Promise.all([
    db.select().from(s.askMessages).where(eq(s.askMessages.projectId, projectId)).orderBy(asc(s.askMessages.createdAt)),
    db.select().from(s.brands).where(eq(s.brands.projectId, projectId)),
    db.select({ name: s.competitors.name }).from(s.competitors).where(eq(s.competitors.projectId, projectId)),
    db.select({ fp: s.actions.fingerprint }).from(s.actions).where(eq(s.actions.projectId, projectId)),
  ]);
  const plannedSet = new Set(planned.map((p) => p.fp));
  const rival = comps[0]?.name ?? "the leader";
  const starters = [`Why does ${rival} win the questions where ${brand.name} is missing?`, `Which sources do engines trust most for our topics?`, `What do answers get wrong about ${brand.name}?`];

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Ask" sub={`Questions answered only from the stored answers and metrics, with links to the evidence. ${CREDIT_COSTS.ask_message + CREDIT_COSTS.ask_tool} credits per question.`} />
      <div className="max-w-[860px] grid gap-4">
        {msgs.length === 0 && (
          <Panel>
            <p className="text-[13px] text-ink-2">Try one of these:</p>
            <ul className="mt-2 grid gap-1.5">
              {starters.map((q) => (
                <li key={q}>
                  <form action={askAction.bind(null, projectId)}>
                    <input type="hidden" name="q" value={q} />
                    <button className="text-[13px] text-left hover:underline underline-offset-4" disabled={!llmAvailable()}>
                      {q}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {msgs.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="justify-self-end max-w-[80%] bg-raised border border-line rounded-[12px] px-4 py-2.5 text-[14px]">
              {m.content}
            </div>
          ) : (
            <Panel key={m.id}>
              <div
                className="md text-[14px]"
                dangerouslySetInnerHTML={{
                  __html: renderMarkdown(m.content).replace(/\[(A\d+)\]/g, (x, label) => {
                    const src = m.sources.find((s) => s.label === label);
                    return src?.answerId ? `<a href="/p/${projectId}/answers/${src.answerId}" class="font-mono text-[11px]">[${label}]</a>` : x;
                  }),
                }}
              />
              {m.sources.length > 0 && (
                <p className="mt-3 text-[12px] text-ink-3">
                  Evidence:{" "}
                  {m.sources.map((src, i) => (
                    <span key={src.label}>
                      {i > 0 && ", "}
                      <Link href={`/p/${projectId}/answers/${src.answerId}`} className="font-mono hover:text-ink">
                        {src.label}
                      </Link>
                    </span>
                  ))}
                </p>
              )}
              {m.suggestedAction && (
                <div className="mt-4 pt-3 border-t border-line flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium">{m.suggestedAction.title}</p>
                    <p className="text-[12px] text-ink-2">
                      <Tag>{KIND_LABEL[m.suggestedAction.kind]}</Tag> {m.suggestedAction.why}
                    </p>
                  </div>
                  {plannedSet.has(`ask:${m.id}`) ? (
                    <span className="text-[12px] text-ink-3">On the plan</span>
                  ) : (
                    <form action={askToPlanAction.bind(null, projectId, m.id)}>
                      <SubmitButton size="sm">Add to plan</SubmitButton>
                    </form>
                  )}
                </div>
              )}
            </Panel>
          ),
        )}
        <form action={askAction.bind(null, projectId)} className="grid gap-2 sticky bottom-4 bg-page/95 backdrop-blur rounded-[12px]">
          <textarea name="q" rows={3} required disabled={!llmAvailable()} placeholder={llmAvailable() ? `Why does ${rival} win agency questions?` : "Ask needs an analysis model (OPENAI_API_KEY or ANTHROPIC_API_KEY)"} className={textareaClass} />
          <div className="flex justify-end">
            <SubmitButton variant="primary" disabled={!llmAvailable()} pendingText="Reading the answers">
              Ask
            </SubmitButton>
          </div>
        </form>
      </div>
    </>
  );
}
