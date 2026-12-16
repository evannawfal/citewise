import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { loadProjectContext } from "@/lib/data/context";
import { findMatches } from "@/lib/analyzer/match";
import { SOURCE_LABEL } from "@/lib/analyzer/urls";
import { platformInfo } from "@/lib/platforms";
import { KIND_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/labels";
import { verdictOf } from "@/lib/data/explore";
import { AnswerText } from "@/components/answer-text";
import { Notice, PageHeader, Panel, Status, Tag, fmtDate, selectClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { correctMentionAction } from "../../actions";

export const metadata = { title: "Answer" };

export default async function AnswerDetail({ params, searchParams }: { params: Promise<{ projectId: string; answerId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId, answerId } = await params;
  const sp = await searchParams;
  const { project } = await requireProject(projectId);
  const db = await getDb();
  const [a] = await db.select().from(s.answers).where(and(eq(s.answers.id, answerId), eq(s.answers.projectId, projectId)));
  if (!a) notFound();
  const [[pv], [prompt], [run], mentions, citations, flags, ctx, siblings, openActions] = await Promise.all([
    db.select().from(s.promptVersions).where(eq(s.promptVersions.id, a.promptVersionId)),
    db.select().from(s.prompts).where(eq(s.prompts.id, a.promptId)),
    db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.id, a.runId)),
    db.select().from(s.mentions).where(eq(s.mentions.answerId, a.id)),
    db.select().from(s.citations).where(eq(s.citations.answerId, a.id)).orderBy(s.citations.position),
    db.select().from(s.accuracyFlags).where(eq(s.accuracyFlags.answerId, a.id)),
    loadProjectContext(projectId),
    // This scan and earlier ones, for the same question on every engine
    db
      .select({ id: s.answers.id, runId: s.answers.runId, platform: s.answers.platform, repetition: s.answers.repetition, versionId: s.answers.promptVersionId, runAt: s.visibilityRuns.createdAt })
      .from(s.answers)
      .innerJoin(s.visibilityRuns, eq(s.visibilityRuns.id, s.answers.runId))
      .where(
        and(
          eq(s.answers.projectId, projectId),
          eq(s.answers.promptId, a.promptId),
          inArray(s.answers.status, ["succeeded", "succeeded_no_citations"]),
          sql`${s.visibilityRuns.createdAt} <= (select created_at from visibility_runs where id = ${a.runId})`,
        ),
      )
      .orderBy(desc(s.visibilityRuns.createdAt), s.answers.platform, s.answers.repetition)
      .limit(300),
    db
      .select({ id: s.actions.id, title: s.actions.title, kind: s.actions.kind, status: s.actions.status })
      .from(s.actions)
      .where(and(eq(s.actions.projectId, projectId), notInArray(s.actions.status, ["dismissed", "verified", "superseded"]), sql`${s.actions.promptIds} @> ${JSON.stringify([a.promptId])}::jsonb`))
      .orderBy(s.actions.rank),
  ]);
  const siblingMentions = siblings.length
    ? await db
        .select({ answerId: s.mentions.answerId, stance: s.mentions.stance, reviewerStance: s.mentions.reviewerStance, listRank: s.mentions.listRank })
        .from(s.mentions)
        .where(and(eq(s.mentions.projectId, projectId), eq(s.mentions.isBrand, true), inArray(s.mentions.answerId, siblings.map((x) => x.id))))
    : [];
  // Per engine: its answers in this scan, and in the latest earlier scan that asked it
  const labelOf = (id: string) => {
    const m = siblingMentions.find((x) => x.answerId === id && x.reviewerStance !== "not_a_mention");
    return m ? { stance: m.reviewerStance ?? m.stance, listRank: m.listRank } : { stance: null, listRank: null };
  };
  const engines = [...new Set(siblings.map((x) => x.platform))].map((platform) => {
    const mine = siblings.filter((x) => x.platform === platform);
    const now = mine.filter((x) => x.runId === a.runId);
    const prevRun = mine.find((x) => x.runId !== a.runId)?.runId;
    const prev = prevRun ? mine.filter((x) => x.runId === prevRun) : [];
    const cell = (xs: typeof mine) => (xs.length ? { id: xs[0].id, reworded: xs[0].versionId !== a.promptVersionId, verdict: verdictOf(xs.map((x) => labelOf(x.id))) } : null);
    return { platform, now: cell(now), prev: cell(prev) };
  });
  const text = a.text ?? "";
  const counted = new Set(mentions.filter((m) => m.reviewerStance !== "not_a_mention").map((m) => m.companyKey));
  const spans = findMatches(text, ctx.matchables, ctx.brand.notConfusedWith)
    .filter((m) => counted.has(m.key))
    .map((m) => ({ start: m.start, end: m.end, isBrand: m.isBrand, name: m.name }));
  const rawJson = JSON.stringify((a.raw as { response?: unknown } | null)?.response ?? null, null, 2);

  return (
    <>
      <Flash sp={sp} />
      <p className="text-[12px] text-ink-3 mb-2">
        <Link href={`/p/${projectId}/answers`} className="hover:text-ink">
          Answers
        </Link>{" "}
        / {platformInfo(a.platform).label}
      </p>
      <PageHeader title={`"${pv.text}"`} sub={<>{prompt.topic}. {prompt.scored ? "Scored prompt" : `Not scored: ${prompt.unscoredReason}`}{pv.version > 1 ? `, wording v${pv.version}` : ""}</>} />

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <div className="grid gap-4 min-w-0">
          <Panel title="Answer as returned" meta={`${platformInfo(a.platform).label}, ${fmtDate(a.observedAt, true)}`}>
            {project.isDemo && <div className="mb-3"><Notice tone="warn">Sample answer generated by the demo engine about fictional companies.</Notice></div>}
            {a.status === "failed" ? (
              <Notice tone="error">
                The call failed after {a.attempts} attempts and is excluded from all metrics, not counted as an absence. Error: {a.error}
              </Notice>
            ) : text ? (
              <AnswerText text={text} spans={spans} cites={citations.map((c) => ({ position: c.position, end: c.charEnd, url: c.url }))} />
            ) : (
              <p className="text-[13px] text-ink-2">The engine returned no answer text for this query{a.platform === "google_ai_overview" ? " (no AI Overview was shown)" : ""}.</p>
            )}
          </Panel>

          {engines.length > 1 || engines.some((e) => e.prev) ? (
            <Panel title="Same question on other engines" meta="This scan and the one before it" pad={false}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Engine</th>
                    <th>This scan</th>
                    <th>Previous scan</th>
                  </tr>
                </thead>
                <tbody>
                  {engines.map((e) => (
                    <tr key={e.platform}>
                      <td className="text-[13px] whitespace-nowrap">
                        {platformInfo(e.platform).short}
                        {e.platform === a.platform && <span className="text-[12px] text-ink-3">, this answer</span>}
                      </td>
                      {[e.now, e.prev].map((c, i) => (
                        <td key={i}>
                          {c ? (
                            <Link href={`/p/${projectId}/answers/${c.id}`} className="hover:underline underline-offset-4">
                              <Status tone={c.verdict.named ? "green" : "red"}>{c.verdict.label}</Status>
                            </Link>
                          ) : (
                            <span className="text-[12px] text-ink-3">No answer</span>
                          )}
                          {c?.reworded && i === 1 && <span className="ml-1.5 text-[11px] text-ink-3">older wording</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          ) : null}

          <Panel title="Citations" meta={a.status === "succeeded_no_citations" ? "This answer came back with no citation data. It is not counted as zero citations." : `${citations.length} sources, in the engine's order`} pad={false}>
            {citations.length ? (
              <table className="data-table">
                <thead>
                  <tr>
                    <th className="num">#</th>
                    <th>Source</th>
                    <th>Type</th>
                  </tr>
                </thead>
                <tbody>
                  {citations.map((c) => (
                    <tr key={c.id}>
                      <td className="num font-mono text-[12px] text-ink-3">{c.position}</td>
                      <td className="max-w-[560px]">
                        <a href={c.url} target="_blank" rel="noreferrer" className="hover:underline underline-offset-4 break-all">
                          {c.title || c.url}
                        </a>
                        <div className="text-[12px] text-ink-3 break-all">{c.url}</div>
                      </td>
                      <td>
                        <Tag className={c.sourceType === "owned" ? "bg-mark-soft border-mark-strong text-ink" : ""}>{c.competitorId ? `${SOURCE_LABEL[c.sourceType]}: ${ctx.nameOf(c.competitorId)}` : SOURCE_LABEL[c.sourceType]}</Tag>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="px-4 py-4 text-[13px] text-ink-2">No citations.</p>
            )}
          </Panel>

          {flags.length > 0 && (
            <Panel title="Accuracy flags" meta="Statements that disagree with your brand facts" pad={false}>
              <ul className="divide-y divide-line">
                {flags.map((f) => (
                  <li key={f.id} className="px-4 py-3 text-[13px]">
                    <p>&quot;{f.claim}&quot;</p>
                    <p className="text-[12px] text-ink-2 mt-1">{f.explanation}</p>
                    <p className="text-[12px] text-ink-3 mt-1">
                      {f.category}, confidence {(f.confidence * 100).toFixed(0)}%, {f.status}
                    </p>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <details className="bg-card border border-line rounded-[4px]">
            <summary className="px-4 h-11 flex items-center text-[13px] font-medium cursor-pointer">Raw provider response</summary>
            <pre className="px-4 pb-4 text-[11px] leading-[16px] font-mono text-ink-2 overflow-auto max-h-[480px]">{rawJson.length > 200_000 ? rawJson.slice(0, 200_000) + "\n[cut here]" : rawJson}</pre>
          </details>
        </div>

        <div className="grid gap-4">
          <Panel title="Labels" meta="Correct any label; metrics use your correction" pad={false}>
            {mentions.length ? (
              <ul className="divide-y divide-line">
                {mentions
                  .sort((x, y) => x.order - y.order)
                  .map((m) => {
                    const stance = m.reviewerStance ?? m.stance;
                    return (
                      <li key={m.id} className="px-4 py-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className={`text-[13px] ${m.isBrand ? "font-medium" : ""}`}>{m.companyName}</span>
                          <Status tone={stance === "recommended" ? "green" : stance === "negative" || stance === "not_a_mention" ? "red" : "gray"}>
                            {stance === "not_a_mention" ? "Not a mention" : stance[0].toUpperCase() + stance.slice(1)}
                            {m.listRank ? `, #${m.listRank}` : ""}
                          </Status>
                        </div>
                        <p className="text-[12px] text-ink-3 mt-1">
                          Matched &quot;{m.matchedText}&quot; by {m.method === "model" ? "the model" : "rule"}, analyzer {m.analyzerVersion}
                          {m.reviewedAt && ", corrected by a reviewer"}
                        </p>
                        {m.stanceReason && <p className="text-[12px] text-ink-2 mt-1 line-clamp-3">{m.stanceReason}</p>}
                        <form action={correctMentionAction.bind(null, projectId, a.id, m.id)} className="mt-2 flex gap-2">
                          <select name="stance" defaultValue={m.reviewerStance ?? m.stance} className={selectClass + " h-7 text-[12px]"} aria-label={`Correct label for ${m.companyName}`}>
                            <option value="recommended">Recommended</option>
                            <option value="neutral">Neutral</option>
                            <option value="negative">Negative</option>
                            <option value="not_a_mention">Not a mention</option>
                            {m.reviewerStance && <option value="reset">Use the analyzer label</option>}
                          </select>
                          <SubmitButton size="sm">Correct label</SubmitButton>
                        </form>
                      </li>
                    );
                  })}
              </ul>
            ) : (
              <p className="px-4 py-4 text-[13px] text-ink-2">{a.status === "failed" ? "No labels: the call failed." : "No tracked company is named in this answer."}</p>
            )}
          </Panel>

          <Panel title="Call record">
            <dl className="grid grid-cols-[120px_1fr] gap-y-2 text-[13px]">
              <dt className="text-ink-3">Engine</dt>
              <dd>{project.isDemo ? "Demo engine" : platformInfo(a.platform, a.model ?? run?.settings.models[a.platform]).method}</dd>
              <dt className="text-ink-3">Model</dt>
              <dd className="font-mono text-[12px] break-all">{a.model ?? run?.settings.models[a.platform] ?? "n/a"}</dd>
              <dt className="text-ink-3">Observed</dt>
              <dd className="tnum">{fmtDate(a.observedAt, true)}</dd>
              <dt className="text-ink-3">Outcome</dt>
              <dd>{a.status === "succeeded" ? "Succeeded" : a.status === "succeeded_no_citations" ? "Succeeded, no citation data" : a.status === "failed" ? "Failed" : a.status}</dd>
              <dt className="text-ink-3">Web search</dt>
              <dd>{a.searchPerformed == null ? "Unknown" : a.searchPerformed ? "Ran" : "Did not run"}</dd>
              <dt className="text-ink-3">Attempts</dt>
              <dd className="tnum">{a.attempts}</dd>
              <dt className="text-ink-3">Latency</dt>
              <dd className="tnum">{a.latencyMs != null ? `${(a.latencyMs / 1000).toFixed(1)} s` : "n/a"}</dd>
              <dt className="text-ink-3">Tokens</dt>
              <dd className="tnum">{a.inputTokens != null ? `${a.inputTokens.toLocaleString()} in, ${(a.outputTokens ?? 0).toLocaleString()} out` : "n/a"}</dd>
              <dt className="text-ink-3">Cost</dt>
              <dd className="tnum">{a.costUsd != null ? `US$${a.costUsd.toFixed(4)}` : "n/a"}</dd>
              <dt className="text-ink-3">Scan</dt>
              <dd>
                <Link href={`/p/${projectId}/answers?run=${a.runId}`} className="font-mono text-[12px] hover:underline">
                  {a.runId}
                </Link>
              </dd>
              <dt className="text-ink-3">Analyzer</dt>
              <dd className="font-mono text-[12px]">{a.analyzedVersion ?? "not analyzed"}</dd>
            </dl>
          </Panel>
          <Panel title="Work on this" meta="Open plan actions for this question" pad={false}>
            {openActions.length ? (
              <ul className="divide-y divide-line">
                {openActions.map((x) => (
                  <li key={x.id} className="px-4 py-3">
                    <Link href={`/p/${projectId}/plan/${x.id}`} className="text-[13px] hover:underline underline-offset-4 line-clamp-2">
                      {x.title}
                    </Link>
                    <div className="mt-1 flex items-center gap-2 text-[12px] text-ink-3">
                      <span>{KIND_LABEL[x.kind] ?? x.kind}</span>
                      <Status tone={STATUS_TONE[x.status]}>{STATUS_LABEL[x.status]}</Status>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-4 text-[13px] text-ink-2">
                No open action targets this question.{" "}
                <Link href={`/p/${projectId}/plan`} className="underline underline-offset-2 hover:text-ink">
                  See the plan
                </Link>
              </p>
            )}
          </Panel>
          <Link href={`/p/${projectId}/answers?prompt=${a.promptId}`} className="text-[13px] text-ink-2 hover:text-ink">
            Every answer to this prompt
          </Link>
        </div>
      </div>
    </>
  );
}
