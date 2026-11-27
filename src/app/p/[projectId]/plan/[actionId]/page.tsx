import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { buildAgentPrompt } from "@/lib/actions/agent-prompt";
import { githubDestination } from "@/lib/actions/execute";
import { llmAvailable } from "@/lib/llm";
import { platformInfo } from "@/lib/platforms";
import { CREDIT_COSTS } from "@/lib/plans";
import { normalizeUrl } from "@/lib/analyzer/urls";
import { KIND_LABEL, PROBLEM_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/labels";
import { Notice, PageHeader, Panel, Status, Tag, fmtDate, inputClass, fmtPct } from "@/components/ui";
import { AutoRefresh, CopyButton, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import * as A from "../../actions";
import { sendActionToAgent } from "../../actions-content";

export const metadata = { title: "Action" };

export default async function ActionDetail({ params, searchParams }: { params: Promise<{ projectId: string; actionId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId, actionId } = await params;
  const sp = await searchParams;
  const { project } = await requireProject(projectId);
  const db = await getDb();
  const [a] = await db.select().from(s.actions).where(and(eq(s.actions.id, actionId), eq(s.actions.projectId, projectId)));
  if (!a) notFound();
  const [events, [brand], contents, changes, gh] = await Promise.all([
    db.select().from(s.actionEvents).where(eq(s.actionEvents.actionId, a.id)).orderBy(desc(s.actionEvents.createdAt)),
    db.select().from(s.brands).where(eq(s.brands.projectId, projectId)),
    db.select().from(s.content).where(eq(s.content.actionId, a.id)).orderBy(desc(s.content.createdAt)),
    db.select().from(s.siteChanges).where(eq(s.siteChanges.actionId, a.id)).orderBy(desc(s.siteChanges.createdAt)),
    githubDestination(projectId),
  ]);
  const prompts = a.promptIds.length
    ? await db.select({ id: s.prompts.id, text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(inArray(s.prompts.id, a.promptIds))
    : [];
  const evidence = a.evidence.answerIds.length
    ? await db
        .select({ id: s.answers.id, platform: s.answers.platform, observedAt: s.answers.observedAt, prompt: s.promptVersions.text })
        .from(s.answers)
        .innerJoin(s.promptVersions, eq(s.promptVersions.id, s.answers.promptVersionId))
        .where(inArray(s.answers.id, a.evidence.answerIds))
    : [];
  const agentPrompt = buildAgentPrompt(a, { brandName: brand.name, domain: project.domain, positioning: brand.positioning, tone: brand.tone, facts: brand.facts, prompts: prompts.map((p) => p.text), repoHint: gh ? `${gh.dest.owner}/${gh.dest.repo}` : null });
  const working = contents.some((c) => c.state === "writing") || changes.some((c) => c.status === "preparing" || c.status === "opening") || (a.status === "in_progress" && (a.kind === "outreach" || a.kind === "community") && !a.draft) || a.status === "done";

  // Measured after it ships: answers to the same prompts before and after
  let measure: null | { before: { n: number; named: number }; after: { n: number; named: number }; doneUrlCites: number } = null;
  if (a.doneAt && a.promptIds.length) {
    const window = 30 * 86_400_000;
    const rows = await db
      .select({ id: s.answers.id, observedAt: s.answers.observedAt })
      .from(s.answers)
      .where(and(inArray(s.answers.promptId, a.promptIds), inArray(s.answers.status, ["succeeded", "succeeded_no_citations"]), gte(s.answers.observedAt, new Date(a.doneAt.getTime() - window)), lt(s.answers.observedAt, new Date(a.doneAt.getTime() + window * 3))));
    const ms = rows.length ? await db.select({ answerId: s.mentions.answerId }).from(s.mentions).where(and(inArray(s.mentions.answerId, rows.map((r) => r.id)), eq(s.mentions.isBrand, true))) : [];
    const named = new Set(ms.map((m) => m.answerId));
    const before = rows.filter((r) => r.observedAt! < a.doneAt!);
    const after = rows.filter((r) => r.observedAt! >= a.doneAt!);
    let doneUrlCites = 0;
    if (a.doneUrl && after.length) {
      const cs = await db.select({ u: s.citations.normalizedUrl }).from(s.citations).where(inArray(s.citations.answerId, after.map((r) => r.id)));
      doneUrlCites = cs.filter((c) => c.u === normalizeUrl(a.doneUrl!)).length;
    }
    measure = { before: { n: before.length, named: before.filter((r) => named.has(r.id)).length }, after: { n: after.length, named: after.filter((r) => named.has(r.id)).length }, doneUrlCites };
  }

  const closed = ["dismissed", "superseded", "verified"].includes(a.status);
  const change = changes[0];

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={working} />
      <p className="text-[12px] text-ink-3 mb-2">
        <Link href={`/p/${projectId}/plan`} className="hover:text-ink">
          Plan
        </Link>{" "}
        / #{a.rank}
      </p>
      <PageHeader
        title={a.title}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <Tag>{KIND_LABEL[a.kind]}</Tag>
            <Tag>{PROBLEM_LABEL[a.problem]}</Tag>
            <Status tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Status>
            <span className="text-ink-3">
              {a.impact} impact, {a.effort} effort, score {a.score}
            </span>
          </span>
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <div className="grid gap-4 min-w-0">
          <Panel title="Why">
            <p className="text-[14px] leading-[22px]">{a.why}</p>
            {a.details.length > 0 && (
              <ul className="mt-3 grid gap-1.5 text-[13px] text-ink-2 list-disc pl-5">
                {a.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
            {a.targetUrl && (
              <p className="mt-3 text-[13px]">
                Target:{" "}
                <a href={a.targetUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 break-all">
                  {a.targetUrl}
                </a>
              </p>
            )}
          </Panel>

          {/* The work itself */}
          {contents.map((c) => (
            <Panel key={c.id} title="Draft" meta={c.state === "writing" ? "Writing: outline, draft, review, revision" : c.state} actions={c.state !== "writing" ? <Link href={`/p/${projectId}/content/${c.id}`} className="text-[12px] text-ink-2 hover:text-ink">Open draft</Link> : null}>
              {c.state === "writing" ? <p className="text-[13px] text-ink-2">Citewise is researching and writing this page. It usually takes a few minutes.</p> : c.state === "failed" ? <Notice tone="error">Drafting failed: {c.error}. No credits were charged.</Notice> : <p className="text-[13px]">{c.title}</p>}
            </Panel>
          ))}

          {change && (
            <Panel title={change.filePath ? `Code change: ${change.filePath}` : "Change specification"} meta={change.status === "in_review" ? "Pull request open" : change.status} pad={false}>
              <div className="p-4 grid gap-3">
                {change.status === "preparing" && <p className="text-[13px] text-ink-2">Finding the file and writing the edit.</p>}
                {change.status === "failed" && <Notice tone="error">{change.failureMessage} You can copy the prompt into your own agent instead.</Notice>}
                {change.summary && <p className="text-[13px]">{change.summary}</p>}
                {change.failureMessage && change.status === "proposed" && <Notice tone="error">{change.failureMessage}</Notice>}
                {change.prUrl && (
                  <a href={change.prUrl} target="_blank" rel="noreferrer" className="text-[13px] underline underline-offset-2">
                    {change.prUrl}
                  </a>
                )}
              </div>
              {change.hunks.length > 0 && (
                <div className="border-t border-line overflow-x-auto">
                  <pre className="text-[12px] leading-[18px] font-mono py-2">
                    {change.hunks.map((h, i) => (
                      <div key={i}>
                        <div className="px-4 text-ink-3 bg-raised">
                          @@ -{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@
                        </div>
                        {h.lines.map((l, j) => (
                          <div key={j} className={`px-4 whitespace-pre ${l.kind === "add" ? "bg-[#e7f1e9] text-[#174f2c]" : l.kind === "remove" ? "bg-[#f9e7e5] text-[#7a1712]" : "text-ink-2"}`}>
                            {l.kind === "add" ? "+ " : l.kind === "remove" ? "- " : "  "}
                            {l.text}
                          </div>
                        ))}
                      </div>
                    ))}
                  </pre>
                </div>
              )}
              {!change.filePath && change.newContent && (
                <div className="border-t border-line p-4">
                  <pre className="text-[12px] leading-[18px] font-mono whitespace-pre-wrap">{change.newContent}</pre>
                  <div className="mt-3">
                    <CopyButton text={change.newContent} label="Copy specification" size="sm" />
                  </div>
                </div>
              )}
              {change.status === "proposed" && (
                <div className="border-t border-line px-4 py-3 flex flex-wrap gap-2">
                  {change.filePath && (
                    <form action={A.openPrAction.bind(null, projectId, a.id, change.id)}>
                      <SubmitButton variant="primary" pendingText="Opening">
                        Make PR, {CREDIT_COSTS.make_pr} credits
                      </SubmitButton>
                    </form>
                  )}
                  <form action={A.discardChangeAction.bind(null, projectId, a.id, change.id)}>
                    <SubmitButton variant="ghost">Discard</SubmitButton>
                  </form>
                </div>
              )}
            </Panel>
          )}

          {(a.kind === "outreach" || a.kind === "community") && (a.draft || a.status === "in_progress") && (
            <Panel title={a.kind === "community" ? "Reply draft" : "Pitch draft"} actions={a.draft ? <CopyButton text={a.draft} size="sm" label="Copy" /> : null}>
              {a.draft ? <pre className="text-[13px] leading-[21px] whitespace-pre-wrap font-sans">{a.draft}</pre> : <p className="text-[13px] text-ink-2">Drafting.</p>}
              {a.draft && <p className="text-[12px] text-ink-3 mt-3">Send it yourself. Citewise never posts or emails on your behalf.</p>}
            </Panel>
          )}

          <Panel title="Evidence" meta={`${evidence.length} answers${a.evidence.urls.length ? `, ${a.evidence.urls.length} pages` : ""}`} pad={false}>
            {evidence.length > 0 && (
              <ul className="divide-y divide-line">
                {evidence.map((e) => (
                  <li key={e.id} className="px-4 py-2 flex items-baseline justify-between gap-3">
                    <Link href={`/p/${projectId}/answers/${e.id}`} className="text-[13px] truncate hover:underline underline-offset-4">
                      {platformInfo(e.platform).short}: &quot;{e.prompt}&quot;
                    </Link>
                    <span className="text-[12px] text-ink-3 shrink-0 tnum">{fmtDate(e.observedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
            {a.evidence.urls.length > 0 && (
              <ul className="border-t border-line px-4 py-2 grid gap-1">
                {a.evidence.urls.map((u) => (
                  <li key={u} className="text-[12px] truncate">
                    <a href={u} target="_blank" rel="noreferrer" className="text-ink-2 hover:text-ink hover:underline">
                      {u}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {!evidence.length && !a.evidence.urls.length && <p className="px-4 py-3 text-[13px] text-ink-2">From the site audit; see Pages for the check.</p>}
          </Panel>

          {measure && (
            <Panel title="Measured after it shipped" meta={`Done ${fmtDate(a.doneAt)}`}>
              <div className="grid sm:grid-cols-3 gap-4 text-[13px]">
                <div>
                  <p className="text-[12px] text-ink-3">Named before (30 days)</p>
                  <p className="mt-1 tnum">
                    {fmtPct(measure.before.n ? (measure.before.named / measure.before.n) * 100 : null)} <span className="font-mono text-[12px] text-ink-3">{measure.before.named}/{measure.before.n}</span>
                  </p>
                </div>
                <div>
                  <p className="text-[12px] text-ink-3">Named after</p>
                  <p className="mt-1 tnum">
                    {fmtPct(measure.after.n ? (measure.after.named / measure.after.n) * 100 : null)} <span className="font-mono text-[12px] text-ink-3">{measure.after.named}/{measure.after.n}</span>
                  </p>
                </div>
                <div>
                  <p className="text-[12px] text-ink-3">Answers citing the shipped URL</p>
                  <p className="mt-1 tnum">{measure.doneUrlCites}</p>
                </div>
              </div>
              <p className="mt-3 text-[12px] text-ink-3">Same prompts on the same engines. A change after shipping is an observation, not proof the work caused it; answers vary from call to call.</p>
            </Panel>
          )}
        </div>

        <div className="grid gap-4">
          <Panel title="Do it">
            <div className="grid gap-2">
              {!closed && a.status !== "done" && (
                <>
                  {a.kind === "new_page" && !contents.some((c) => c.state !== "discarded" && c.state !== "failed") && (
                    <>
                      <form action={A.executeActionAction.bind(null, projectId, a.id, "agent")}>
                        <SubmitButton variant="primary" className="w-full" disabled={!llmAvailable()} pendingText="Starting">
                          Have Citewise write it, about {CREDIT_COSTS.article_agent} credits
                        </SubmitButton>
                      </form>
                      <form action={A.executeActionAction.bind(null, projectId, a.id, "one_shot")}>
                        <SubmitButton className="w-full" disabled={!llmAvailable()} pendingText="Starting">
                          Quick draft, about {CREDIT_COSTS.article_quick} credits
                        </SubmitButton>
                      </form>
                    </>
                  )}
                  {(a.kind === "page_edit" || a.kind === "technical") && (!change || ["discarded", "failed"].includes(change.status)) && (
                    <form action={A.executeActionAction.bind(null, projectId, a.id, "agent")}>
                      <SubmitButton variant="primary" className="w-full" disabled={!llmAvailable()} pendingText="Starting">
                        {gh ? "Prepare the code change" : "Write a change specification"}
                      </SubmitButton>
                    </form>
                  )}
                  {(a.kind === "outreach" || a.kind === "community") && !a.draft && a.status === "suggested" && (
                    <form action={A.executeActionAction.bind(null, projectId, a.id, "agent")}>
                      <SubmitButton variant="primary" className="w-full" disabled={!llmAvailable()} pendingText="Starting">
                        Draft the {a.kind === "community" ? "reply" : "pitch"}, {CREDIT_COSTS.pitch_draft} credits
                      </SubmitButton>
                    </form>
                  )}
                  <form action={sendActionToAgent.bind(null, projectId, a.id)}>
                    <SubmitButton className="w-full" disabled={!llmAvailable()} pendingText="Starting">
                      Send to the Citewise agent
                    </SubmitButton>
                  </form>
                  {a.kind === "outreach" && (
                    <Link href={`/p/${projectId}/outreach/campaigns?action=${a.id}`} className="h-8 px-3 rounded-[6px] border border-line-strong bg-card text-[13px] font-medium inline-flex items-center justify-center hover:bg-raised">
                      Start an email campaign
                    </Link>
                  )}
                  <CopyButton text={agentPrompt} label="Copy prompt for your agent" variant="ghost" />
                </>
              )}
              {a.status === "suggested" && (
                <form action={A.transitionAction.bind(null, projectId, a.id, "start")}>
                  <SubmitButton variant="ghost" className="w-full">
                    I will do it myself
                  </SubmitButton>
                </form>
              )}
              {a.kind === "outreach" && ["suggested", "in_progress"].includes(a.status) && (
                <form action={A.transitionAction.bind(null, projectId, a.id, "sent")}>
                  <SubmitButton variant="ghost" className="w-full">
                    Mark pitch sent
                  </SubmitButton>
                </form>
              )}
            </div>
            {!closed && a.status !== "done" && (
              <form action={A.completeActionAction.bind(null, projectId, a.id)} className="mt-4 pt-4 border-t border-line grid gap-2">
                <label className="text-[12px] font-medium text-ink-2" htmlFor="done-url">
                  Finished? Give the URL of the page or pull request
                </label>
                <input id="done-url" name="url" defaultValue={a.doneUrl ?? a.targetUrl ?? ""} placeholder="https://" className={inputClass} />
                <SubmitButton pendingText="Saving">Mark done</SubmitButton>
              </form>
            )}
            {(a.status === "done" || a.status === "unverified" || a.status === "verified") && (
              <div className="mt-2 grid gap-2">
                {a.checkNote && <p className="text-[13px] text-ink-2">{a.checkNote}</p>}
                <form action={A.transitionAction.bind(null, projectId, a.id, "check")}>
                  <SubmitButton className="w-full" pendingText="Checking">
                    Check again
                  </SubmitButton>
                </form>
              </div>
            )}
            <div className="mt-4 pt-4 border-t border-line flex flex-wrap gap-2">
              {a.status === "dismissed" ? (
                <form action={A.transitionAction.bind(null, projectId, a.id, "restore")}>
                  <SubmitButton size="sm">Restore</SubmitButton>
                </form>
              ) : (
                !closed && (
                  <form action={A.transitionAction.bind(null, projectId, a.id, "dismiss")}>
                    <SubmitButton size="sm" variant="ghost">
                      Dismiss
                    </SubmitButton>
                  </form>
                )
              )}
            </div>
          </Panel>

          <Panel title="Ownership and rank">
            <form action={A.ownerAction.bind(null, projectId, a.id)} className="flex gap-2">
              <input name="owner" defaultValue={a.owner ?? ""} placeholder="Owner" className={inputClass} aria-label="Owner" />
              <SubmitButton size="sm">Save</SubmitButton>
            </form>
            <form action={A.rankOverrideAction.bind(null, projectId, a.id)} className="flex gap-2 mt-2">
              <input name="rank" type="number" min={1} defaultValue={a.rankOverride ?? ""} placeholder={`Rank (now ${a.rank})`} className={inputClass} aria-label="Rank override" />
              <SubmitButton size="sm">Set rank</SubmitButton>
            </form>
            <p className="mt-2 text-[12px] text-ink-3">Ranked by gap size, buyer intent, effort and evidence. Leave rank empty to use the computed order.</p>
          </Panel>

          {prompts.length > 0 && (
            <Panel title="Prompts it should move" pad={false}>
              <ul className="divide-y divide-line">
                {prompts.map((p) => (
                  <li key={p.id} className="px-4 py-2 text-[13px]">
                    <Link href={`/p/${projectId}/answers?prompt=${p.id}`} className="hover:underline underline-offset-4">
                      {p.text}
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel title="History" pad={false}>
            <ol className="divide-y divide-line">
              {events.map((e) => (
                <li key={e.id} className="px-4 py-2 text-[12px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-ink">{e.kind.replace(/_/g, " ")}</span>
                    <span className="text-ink-3 tnum">{fmtDate(e.createdAt, true)}</span>
                  </div>
                  <p className="text-ink-3">
                    {e.actor}
                    {e.note ? `: ${e.note}` : ""}
                  </p>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>
    </>
  );
}
