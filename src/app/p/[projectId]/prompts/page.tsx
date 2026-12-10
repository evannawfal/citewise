import Link from "next/link";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { promptAnalytics } from "@/lib/metrics";
import { promptCap } from "@/lib/services/prompts";
import { Empty, PageHeader, Panel, Rate, Status, Tag, fmtAgo, fmtPct, inputClass, selectClass, textareaClass } from "@/components/ui";
import { AutoRefresh, SubmitButton } from "@/components/client";
import { FilterBar } from "@/components/filters";
import { byTopic, byWeakest, isNotWinning } from "@/lib/data/explore";
import { Flash } from "@/components/flash";
import * as A from "../actions";
import { suggestPrompts } from "../actions-search";

export const metadata = { title: "Prompts" };

const PERSONA: Record<string, string> = { discoverer: "Discoverer", buyer: "Buyer", evaluator: "Evaluator", competitor: "Names a competitor", branded: "Names you" };

export default async function Prompts({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  await requireProject(projectId);
  const db = await getDb();
  const [rows, cap, suggestions, [run], rivals, openActions] = await Promise.all([
    promptAnalytics(projectId, { rangeDays: 30 }),
    promptCap(projectId),
    db.select().from(s.promptSuggestions).where(and(eq(s.promptSuggestions.projectId, projectId), eq(s.promptSuggestions.status, "pending"))),
    db.select().from(s.promptSuggestionRuns).where(eq(s.promptSuggestionRuns.projectId, projectId)).orderBy(desc(s.promptSuggestionRuns.createdAt)).limit(1),
    db.select({ id: s.competitors.id, name: s.competitors.name }).from(s.competitors).where(and(eq(s.competitors.projectId, projectId), eq(s.competitors.status, "tracked"))),
    db.select({ id: s.actions.id, promptIds: s.actions.promptIds }).from(s.actions).where(and(eq(s.actions.projectId, projectId), notInArray(s.actions.status, ["dismissed", "verified", "superseded"]))),
  ]);
  const rivalId = new Map(rivals.map((r) => [r.name, r.id]));
  const actionsByPrompt = new Map<string, string[]>();
  for (const a of openActions) for (const pid of a.promptIds) actionsByPrompt.set(pid, [...(actionsByPrompt.get(pid) ?? []), a.id]);
  const researching = run && (run.status === "queued" || run.status === "running");
  const topics = [...new Set(rows.map((r) => r.topic))].sort();
  const filtered = rows
    .filter((r) => !sp.topic || r.topic === sp.topic)
    .filter((r) => !sp.status || r.status === sp.status)
    .filter((r) => !sp.scope || r.scope === sp.scope)
    .filter((r) => sp.show !== "losing" || isNotWinning(r))
    .sort(sp.sort === "topic" ? byTopic : byWeakest);
  const base = `/p/${projectId}/prompts`;
  const categoryN = rows.filter((r) => r.scope === "category").length;

  return (
    <>
      <Flash sp={sp} />
      <PageHeader
        title="Prompts"
        sub="The buyer questions asked on every engine, every scan. Niche questions come from your own site; category questions from the product category alone. Questions that name you or a competitor are tracked but do not count toward visibility."
        actions={
          <span className="text-[12px] text-ink-2 tnum">
            <span className="font-mono">{cap.occupied}/{cap.cap}</span> prompt slots used
          </span>
        }
      />
      <FilterBar
        base={base}
        params={sp}
        groups={[
          { key: "topic", label: "Topic", allLabel: "All topics", options: topics.map((t) => ({ value: t, label: t })) },
          { key: "status", label: "Status", allLabel: "Any status", options: [{ value: "active", label: "Active" }, { value: "paused", label: "Paused" }] },
          { key: "show", label: "Show", allLabel: "All prompts", options: [{ value: "losing", label: "Not winning" }] },
          { key: "sort", label: "Sort", options: [{ value: "weakest", label: "Weakest first" }, { value: "topic", label: "By topic" }], defaultValue: "weakest" },
          { key: "scope", label: "Questions", allLabel: "Niche and category", options: [{ value: "niche", label: "Niche" }, { value: "category", label: "Category" }] },
        ]}
      />

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
        <Panel title="Tracked prompts" meta={`${filtered.length} shown, last 30 days`} pad={false}>
          {filtered.length ? (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Prompt</th>
                    <th>Topic</th>
                    <th className="num">Visibility</th>
                    <th className="num">Share of voice</th>
                    <th className="num" title="1 when first, 1/2 when second, 0 when not named; averaged over the prompt's answers">Prominence</th>
                    <th>Leader</th>
                    <th className="num">Answers</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((p) => (
                    <tr key={p.id}>
                      <td className="max-w-[420px]">
                        <details className="group">
                          <summary className="cursor-pointer list-none">
                            <span className={p.status === "paused" ? "text-ink-3" : ""}>{p.text}</span>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <Tag className={p.scope === "category" ? "text-accent-ink" : undefined}>{p.scope === "category" ? "Category" : "Niche"}</Tag>
                              <Tag>{PERSONA[p.persona]}</Tag>
                              {p.scope === "category" && p.demand != null && (
                                <span className="text-[11px] text-ink-3 tnum" title={p.demandSource === "search_console" ? "Search Console impressions for matched queries" : `Monthly Google searches for "${p.demandKeyword}"`}>
                                  {p.demand.toLocaleString()} {p.demandSource === "search_console" ? "impressions" : "searches/mo"}
                                </span>
                              )}
                              {!p.scored && <Tag className="text-warn">Not scored</Tag>}
                              {p.status === "paused" && <Status tone="amber">Paused</Status>}
                              {(p.version ?? 1) > 1 && <span className="text-[11px] text-ink-3 font-mono">v{p.version}</span>}
                            </div>
                          </summary>
                          <form action={A.editPromptAction.bind(null, projectId, p.id)} className="mt-2 flex gap-2">
                            <input name="text" defaultValue={p.text ?? ""} className={inputClass} aria-label="New wording" />
                            <SubmitButton size="sm">Reword</SubmitButton>
                          </form>
                          <p className="mt-1 text-[11px] text-ink-3">Rewording keeps history; earlier answers stay tied to the old wording.</p>
                          <form action={A.setPromptScopeAction.bind(null, projectId, p.id)} className="mt-2 flex gap-2">
                            <select name="scope" defaultValue={p.scope} className={selectClass + " w-[130px]"} aria-label="Question type">
                              <option value="niche">Niche</option>
                              <option value="category">Category</option>
                            </select>
                            <input name="keyword" defaultValue={p.demandKeyword ?? ""} placeholder="Search term, for demand" className={inputClass} aria-label="Search term" />
                            <SubmitButton size="sm">Save</SubmitButton>
                          </form>
                        </details>
                      </td>
                      <td className="text-[13px] text-ink-2 whitespace-nowrap">{p.topic}</td>
                      <td className="num">{p.scored ? <Rate f={p.visibility} href={`/p/${projectId}/answers?prompt=${p.id}&range=30`} /> : <span className="text-ink-3 text-[12px]">{p.unscoredReason}</span>}</td>
                      <td className="num">
                        <Rate f={p.shareOfVoice} />
                      </td>
                      <td className="num tnum">{p.executions ? fmtPct(p.prominence) : "n/a"}</td>
                      <td className="text-[13px] whitespace-nowrap">
                        {p.leader ? (
                          <>
                            {p.leader.tracked && rivalId.has(p.leader.name) ? (
                              <Link href={`/p/${projectId}/answers?prompt=${p.id}&company=${rivalId.get(p.leader.name)}&range=30`} className="hover:underline underline-offset-4">
                                {p.leader.name}
                              </Link>
                            ) : (
                              p.leader.name
                            )}
                            {!p.leader.tracked && (
                              <Link href={`/p/${projectId}/competitors`} className="text-[11px] text-ink-3 hover:text-ink hover:underline underline-offset-4">
                                {" "}
                                not tracked, add
                              </Link>
                            )}
                          </>
                        ) : (
                          <span className="text-ink-3">None</span>
                        )}
                      </td>
                      <td className="num tnum" title={p.lastObservedAt ? `Last answer ${fmtAgo(p.lastObservedAt)}` : undefined}>
                        <Link href={`/p/${projectId}/answers?prompt=${p.id}&range=30&status=ok`} className="hover:underline underline-offset-4">
                          {p.executions}
                        </Link>
                        {p.failed ? <span className="text-neg text-[12px]">, {p.failed} failed</span> : null}
                        {actionsByPrompt.get(p.id) && (
                          <div className="text-[12px]">
                            <Link href={actionsByPrompt.get(p.id)!.length === 1 ? `/p/${projectId}/plan/${actionsByPrompt.get(p.id)![0]}` : `/p/${projectId}/plan`} className="text-ink-2 hover:text-ink underline underline-offset-2">
                              {actionsByPrompt.get(p.id)!.length} open {actionsByPrompt.get(p.id)!.length === 1 ? "action" : "actions"}
                            </Link>
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap">
                        <div className="flex gap-1 justify-end">
                          <form action={A.setPromptStatusAction.bind(null, projectId, p.id, p.status === "paused" ? "active" : "paused")}>
                            <SubmitButton size="sm" variant="ghost">
                              {p.status === "paused" ? "Resume" : "Pause"}
                            </SubmitButton>
                          </form>
                          <form action={A.setPromptStatusAction.bind(null, projectId, p.id, "archived")}>
                            <SubmitButton size="sm" variant="ghost" confirm={`Stop tracking "${p.text}"? Its history is kept.`}>
                              Stop
                            </SubmitButton>
                          </form>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={rows.length ? "No prompts match these filters" : "No prompts yet"} body="Add the questions your buyers type into ChatGPT or Gemini, without your brand name." />
          )}
        </Panel>

        <div className="grid gap-4">
          <Panel title="Add prompts">
            <form action={A.addPromptsAction.bind(null, projectId)} className="grid gap-3">
              <textarea name="text" rows={4} required placeholder={"One per line, the way a buyer types it\nbest scheduling software for physio clinics"} className={textareaClass} />
              <div className="grid grid-cols-2 gap-2">
                <input name="topic" list="topics" placeholder="Topic" className={inputClass} />
                <datalist id="topics">
                  {topics.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
                <select name="persona" defaultValue="discoverer" className={selectClass} aria-label="Persona">
                  <option value="discoverer">Discoverer</option>
                  <option value="buyer">Buyer</option>
                  <option value="evaluator">Evaluator</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select name="scope" defaultValue="niche" className={selectClass} aria-label="Question type">
                  <option value="niche">Niche question</option>
                  <option value="category">Category question</option>
                </select>
                <input name="keyword" placeholder="Search term (category)" className={inputClass} aria-label="Search term" />
              </div>
              <select name="intent" defaultValue="awareness" className={selectClass} aria-label="Intent">
                <option value="purchase">Purchase intent</option>
                <option value="comparison">Comparison</option>
                <option value="alternatives">Alternatives</option>
                <option value="use_case">Use case</option>
                <option value="awareness">Awareness</option>
              </select>
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-ink-3 tnum">{cap.remaining} slots left</span>
                <SubmitButton variant="primary" pendingText="Adding">
                  Add
                </SubmitButton>
              </div>
            </form>
          </Panel>

          <Panel
            title="Suggested questions"
            meta={suggestions.length ? `${suggestions.length} to review` : undefined}
            actions={
              <span className="flex gap-1.5">
                <form action={A.suggestCategoryAction.bind(null, projectId, "/prompts")}>
                  <SubmitButton size="sm" variant="ghost" title="Broad questions written from the product category alone, never your site" pendingText="Writing">
                    Category
                  </SubmitButton>
                </form>
                <form action={suggestPrompts.bind(null, projectId)}>
                  <input type="hidden" name="count" value="10" />
                  <SubmitButton size="sm" disabled={!!researching} title="From Search Console questions, People Also Ask, threads asking for recommendations, and your site" pendingText="Starting">
                    {researching ? "Researching" : "Research more"}
                  </SubmitButton>
                </form>
              </span>
            }
            pad={false}
          >
            <AutoRefresh active={!!researching} />
            {run && !researching && run.finishedAt && (
              <p className="px-4 py-2 border-b border-line text-[12px] text-ink-3">
                Last research added {run.added} suggestion{run.added === 1 ? "" : "s"}
                {Object.keys(run.sources).length ? ` (${Object.entries(run.sources).map(([k, v]) => `${v} from ${k.replace(/_/g, " ")}`).join(", ")})` : ""}.{run.reason ? ` ${run.reason}` : ""}
              </p>
            )}
            {suggestions.length ? (
              <ul className="divide-y divide-line">
                {suggestions.map((sg) => (
                  <li key={sg.id} className="px-4 py-3">
                    <p className="text-[13px]">{sg.text}</p>
                    <p className="text-[12px] text-ink-3 mt-0.5">
                      {sg.scope === "category" && <Tag className="mr-1.5">Category</Tag>}
                      {sg.topic}. {sg.reason}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <form action={A.acceptSuggestionAction.bind(null, projectId, sg.id)}>
                        <SubmitButton size="sm">Track</SubmitButton>
                      </form>
                      <form action={A.dismissSuggestionAction.bind(null, projectId, sg.id)}>
                        <SubmitButton size="sm" variant="ghost">
                          Dismiss
                        </SubmitButton>
                      </form>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-4 text-[13px] text-ink-2">Suggestions wait here until you approve them, so the tracked baseline never changes silently.</p>
            )}
          </Panel>

          {rows.length > 0 && categoryN / rows.length < 0.2 && (
            <Panel title="Mostly niche questions">
              <p className="text-[13px] text-ink-2">
                {categoryN ? `Only ${categoryN} of ${rows.length}` : `None of the ${rows.length}`} tracked questions are category questions. Questions written from your own site tend to put you first; category questions show who AIs name when someone shops the market.
              </p>
              <form action={A.suggestCategoryAction.bind(null, projectId, "/prompts")} className="mt-3">
                <SubmitButton size="sm" pendingText="Writing">
                  Write category questions
                </SubmitButton>
              </form>
            </Panel>
          )}

          {topics.length > 0 && (
            <Panel title="Topics" pad={false}>
              <ul className="divide-y divide-line">
                {topics.map((t) => (
                  <li key={t} className="px-4 h-10 flex items-center justify-between gap-2 text-[13px]">
                    <span className="truncate">{t}</span>
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-[12px] text-ink-3">{rows.filter((r) => r.topic === t).length}</span>
                      <form action={A.archiveTopicAction.bind(null, projectId, t)}>
                        <SubmitButton size="sm" variant="ghost" confirm={`Stop tracking every prompt in ${t}?`}>
                          Stop
                        </SubmitButton>
                      </form>
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
