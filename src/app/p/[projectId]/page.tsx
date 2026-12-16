import Link from "next/link";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { overview, METRIC_DEFINITIONS } from "@/lib/metrics";
import { platformInfo } from "@/lib/platforms";
import { resolveEngineModel } from "@/lib/engine-models";
import { failureReason, runProgress } from "@/lib/scans";
import { researchState } from "@/lib/research";
import { KIND_LABEL, STATUS_LABEL } from "@/lib/labels";
import { Bar, Delta, Empty, Fraction, Notice, PageHeader, Panel, Rate, Stat, Status, Tag, ButtonLink, fmtAgo, fmtPct } from "@/components/ui";
import { TrendChart } from "@/components/trend-chart";
import { FilterBar } from "@/components/filters";
import { Flash } from "@/components/flash";
import { AutoRefresh, SubmitButton } from "@/components/client";
import { RunFirstScan } from "@/components/run-first-scan";
import { suggestCategoryAction } from "./actions";

export const metadata = { title: "Overview" };

const IMPACT_LABEL: Record<string, string> = { high: "High impact", medium: "Medium impact", low: "Low impact" };
const EFFORT_LABEL: Record<string, string> = { small: "Small effort", medium: "Medium effort", large: "Large effort" };
// Fewer answers than this say too little about a topic to call it weakest
const MIN_TOPIC_ANSWERS = 3;
// Below this a dashboard is mostly zeros; show scan progress instead
const MIN_ANSWERS_FOR_DASHBOARD = 10;

// Rough time left from the pace so far; before enough answers land, the same
// estimate the scan was queued with.
function minutesLeft(run: { startedAt: Date | null }, p: { total: number; pending: number; done: number }) {
  if (run.startedAt && p.done >= 5) {
    const elapsedMin = (Date.now() - run.startedAt.getTime()) / 60_000;
    if (elapsedMin > 0) return p.pending / (p.done / elapsedMin);
  }
  return Math.max(1, Math.ceil(p.total / 8));
}

const RANGES = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
];

export default async function Overview({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { project } = await requireProject(projectId);
  const rangeDays = Number(sp.range ?? 30) || 30;
  const scope = sp.scope === "niche" || sp.scope === "category" ? sp.scope : null;
  const ov = await overview(projectId, { rangeDays, platform: sp.platform, topic: sp.topic, scope });
  const db = await getDb();
  const [pulse, nextUp, doneActions, rs] = await Promise.all([
    db.select().from(s.notifications).where(eq(s.notifications.projectId, projectId)).orderBy(desc(s.notifications.createdAt)).limit(6),
    db.select().from(s.actions).where(and(eq(s.actions.projectId, projectId), inArray(s.actions.status, ["suggested", "in_progress"]))).orderBy(s.actions.rank).limit(4),
    db
      .select({ id: s.actions.id, title: s.actions.title, doneAt: s.actions.doneAt })
      .from(s.actions)
      .where(and(eq(s.actions.projectId, projectId), isNotNull(s.actions.doneAt), inArray(s.actions.status, ["done", "verified", "unverified"]))),
    researchState(projectId),
  ]);
  const base = `/p/${projectId}`;
  const answersHref = (extra: string) => `${base}/answers?range=${rangeDays}${sp.platform ? `&platform=${sp.platform}` : ""}${sp.topic ? `&topic=${encodeURIComponent(sp.topic)}` : ""}${extra}`;
  const writeCategory = suggestCategoryAction.bind(null, projectId, "/prompts");
  const engines = [...new Set(ov.providerBreakdown.filter((p) => p.answerCount > 0).map((p) => platformInfo(p.platform).label))];
  const b = ov.brand;
  const leader = ov.leaderboard[0];
  const run = ov.latestRun;
  const runFailed = run && (run.status === "partial" || run.status === "failed");
  const reason = run?.status === "failed" ? await failureReason(run.id) : null;
  const scanning = !!run && (run.status === "queued" || run.status === "running");
  const marks = doneActions.filter((a) => a.doneAt).map((a) => ({ date: a.doneAt!.toISOString().slice(0, 10), label: a.title, href: `${base}/plan/${a.id}` }));
  const verdictAction = nextUp.find((a) => a.status === "suggested") ?? nextUp[0];
  // Weakest first: lowest brand visibility, bigger samples breaking ties
  const topics = ov.topicRankings
    .map((t) => ({ ...t, brand: t.ranked.find((r) => r.isBrand)! }))
    .sort((a, b) => (a.brand.visibility.pct ?? 0) - (b.brand.visibility.pct ?? 0) || b.answers - a.answers);
  const weakest = topics.find((t) => t.answers >= MIN_TOPIC_ANSWERS && t.brandRank !== 1);

  if (scanning && ov.window.inScope < MIN_ANSWERS_FOR_DASHBOARD) {
    const progress = await runProgress(run.id);
    const pct = progress.total ? (progress.done / progress.total) * 100 : 0;
    const left = minutesLeft(run, progress);
    return (
      <>
        <Flash sp={sp} />
        <PageHeader title="Overview" sub="Your first scan is running. This page fills in as engines answer." />
        <Panel title="First scan" meta={`${progress.done} of ${progress.total} answers collected`}>
          <div className="grid gap-4 max-w-[640px]">
            <div className="grid gap-2">
              <Bar pct={pct} tone="accent" />
              <p className="text-[13px] text-ink-2 tnum">
                {progress.done} of {progress.total} answers collected{progress.failed ? <span className="text-neg">, {progress.failed} failed</span> : null}. {left < 1 ? "Under a minute left." : `About ${Math.ceil(left)} ${Math.ceil(left) === 1 ? "minute" : "minutes"} left.`}
              </p>
            </div>
            <ul className="grid gap-1 text-[12px] text-ink-2">
              {Object.entries(progress.platforms).map(([platform, p]) => (
                <li key={platform} className="flex justify-between gap-3">
                  <span>{platformInfo(platform as Parameters<typeof platformInfo>[0]).label}</span>
                  <span className="tnum">
                    {p.total - p.pending} of {p.total}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-[12px] text-ink-3">When the scan finishes, research reads your site and builds the plan.</p>
            {progress.done > progress.failed && (
              <div>
                <ButtonLink href={`${base}/answers?run=${run.id}`}>Read answers as they arrive</ButtonLink>
              </div>
            )}
          </div>
        </Panel>
      </>
    );
  }

  if (!ov.window.answerCount && (!run || runFailed)) {
    return (
      <>
        <PageHeader title="Overview" />
        <Panel>
          <Empty
            title="No answers yet"
            body={
              runFailed ? (
                <>
                  The latest scan collected no answers{reason ? `: ${reason}` : ""}.{" "}
                  <Link href={`${base}/runs`} className="underline underline-offset-2">
                    See the scan
                  </Link>
                </>
              ) : (
                <>The first scan asks every tracked prompt on each connected engine. Results appear here as answers come in.</>
              )
            }
            action={<RunFirstScan projectId={projectId} project={project} />}
          />
        </Panel>
      </>
    );
  }

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={!!rs.running} />
      <PageHeader
        title="Overview"
        sub={
          <>
            How often {ov.brandName} appears when buyers ask AI assistants, across {engines.length ? engines.join(", ") : "no engines yet"}. Unbranded prompts only; failed calls are excluded.
          </>
        }
      />
      {b.visibility.den > 0 && (
        <p className="-mt-3 mb-5 max-w-[80ch] text-[15px] leading-[22px]">
          {ov.brandName} appears in {fmtPct(b.visibility.pct)} of answers ({b.visibility.num} of {b.visibility.den})
          {b.rank != null && (
            <>
              , ranking {b.rank === 1 ? "first" : b.rank} of {b.companiesNamed} companies named
              {leader && !leader.isBrand && <>, behind {leader.name} at {fmtPct(leader.visibility.pct)}</>}
            </>
          )}
          .{" "}
          {weakest && (
            <>
              Weakest topic is {weakest.topic}, where it is named in {fmtPct(weakest.brand.visibility.pct)} of {weakest.answers} answers.{" "}
            </>
          )}
          {verdictAction && (
            <>
              {verdictAction.status === "in_progress" ? "In progress: " : "Start with: "}
              <Link href={`${base}/plan/${verdictAction.id}`} className="underline underline-offset-2">
                {verdictAction.title}
              </Link>
              .
            </>
          )}
        </p>
      )}
      <FilterBar
        base={base}
        params={sp}
        groups={[
          { key: "range", label: "Period", options: RANGES, defaultValue: "30" },
          { key: "platform", label: "Engine", allLabel: "All engines", options: ov.providerBreakdown.filter((p) => p.answerCount).map((p) => ({ value: p.platform, label: platformInfo(p.platform).short })) },
          { key: "scope", label: "Questions", allLabel: "All questions", options: [{ value: "niche", label: "Niche" }, { value: "category", label: "Category" }] },
        ]}
      />
      {ov.narrow && !scope && (
        <div className="mb-4">
          <Notice tone="warn">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                {ov.brandName} comes first on {ov.narrow.firstOn} of {ov.narrow.of} questions. That usually means the questions follow your own wording, not how people shop the category
                {ov.narrow.categoryPrompts ? ` (only ${ov.narrow.categoryPrompts} are category questions)` : " (none are category questions)"}. Add broad category questions to see who AIs name for the market.
              </span>
              <form action={writeCategory}>
                <SubmitButton size="sm" pendingText="Writing">
                  Write category questions
                </SubmitButton>
              </form>
            </div>
          </Notice>
        </div>
      )}
      {runFailed && (
        <div className="mb-4">
          <Notice tone={run.status === "failed" ? "error" : "warn"}>
            {run.status === "failed"
              ? `The latest ${run.trigger === "schedule" ? "scheduled " : ""}scan failed and collected no answers${reason ? `: ${reason}` : ""}. The numbers below come from earlier scans.`
              : "Latest scan is partial: some calls failed. They are excluded from every number below, not counted as absences."}{" "}
            <Link href={`${base}/runs`} className="underline underline-offset-2">
              See the scan
            </Link>
          </Notice>
        </div>
      )}

      <div className="grid xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)] gap-4 items-start">
        <div>
          <div className="grid grid-cols-2 gap-4">
            <Stat label="Visibility" value={fmtPct(b.visibility.pct, 1)} sub={<Link href={answersHref("&company=brand")} className="hover:underline underline-offset-4"><Fraction f={b.visibility} /></Link>} foot={<Delta value={b.visibilityDelta} compare={`vs prior ${rangeDays} days`} />} />
            <Stat label="Recommended" value={fmtPct(b.recommendation.pct, 1)} sub={<Link href={answersHref("&company=brand&stance=recommended")} className="hover:underline underline-offset-4"><Fraction f={b.recommendation} /></Link>} foot={<Delta value={b.recommendationDelta} compare={`vs prior ${rangeDays} days`} />} />
            <Stat label="Citation share" value={fmtPct(b.citationShare.pct, 1)} sub={<Link href={answersHref("&cited=owned")} className="hover:underline underline-offset-4"><Fraction f={b.citationShare} /></Link>} foot={<Delta value={b.citationShareDelta} compare={`vs prior ${rangeDays} days`} />} />
            <Stat
              label="Prominence"
              value={fmtPct(b.prominence, 1)}
              sub={<span className="text-[12px] text-ink-3 tnum" title={METRIC_DEFINITIONS.position}>{b.averagePosition != null ? `place ${b.averagePosition.toFixed(1)} when named` : "never named"}</span>}
              foot={<Delta value={b.prominenceDelta} compare={`vs prior ${rangeDays} days`} />}
            />
          </div>
          <p className="mt-2 text-[12px] text-ink-3">
            {ov.window.inScope.toLocaleString()} in-scope answers from {ov.promptsMeasured} prompts; {ov.window.failed} failed calls excluded.{b.visibilityDelta == null ? ` No earlier ${rangeDays}-day period to compare yet.` : ""} Question coverage {fmtPct(b.coverage.pct)} <Fraction f={b.coverage} />.{" "}
            <span title={Object.values(METRIC_DEFINITIONS).join("\n")} className="underline decoration-dotted underline-offset-2 cursor-help">
              How these are counted
            </span>
          </p>
        </div>
        <Panel title="Next up" meta="Top of the plan" actions={<Link href={`${base}/plan`} className="text-[12px] text-ink-2 hover:text-ink">Open plan</Link>} pad={false}>
          {rs.running && (
            <p className="px-4 py-2.5 border-b border-line text-[12px] text-ink-2">
              Research is running: <span className="text-ink">{rs.running.stage ?? "Queued"}</span>. New work appears here when it finishes.
            </p>
          )}
          {nextUp.length ? (
            <ul className="divide-y divide-line">
              {nextUp.map((a) => (
                <li key={a.id} className="px-4 py-2.5">
                  <Link href={`${base}/plan/${a.id}`} className="text-[13px] hover:underline underline-offset-4 line-clamp-2">
                    {a.title}
                  </Link>
                  <p className="text-[12px] text-ink-3 mt-0.5 line-clamp-1">{a.why}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Tag>{KIND_LABEL[a.kind] ?? a.kind}</Tag>
                    <Tag>{IMPACT_LABEL[a.impact] ?? a.impact}</Tag>
                    <Tag>{EFFORT_LABEL[a.effort] ?? a.effort}</Tag>
                    {a.status === "in_progress" && <Tag>{STATUS_LABEL.in_progress}</Tag>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            !rs.running && (
              <p className="px-4 py-6 text-[13px] text-ink-2">
                {scanning || !rs.hasScan
                  ? "The plan is built after the first scan finishes."
                  : rs.last?.status === "failed"
                    ? "The last research run failed. Run it again from the Plan page."
                    : "No open work right now."}
              </p>
            )
          )}
        </Panel>
      </div>

      {!scope && (
        <div className="mt-6 grid md:grid-cols-2 gap-4">
          <ScopeCard title="Your niche" body="Questions written from your own site and positioning" s={ov.scopes.niche} brandName={ov.brandName} href={`${base}?range=${rangeDays}&scope=niche`} />
          <ScopeCard
            title={ov.category ? `Your category: ${ov.category}` : "Your category"}
            body={ov.scopes.category.withDemand ? `Broad questions, weighted by monthly searches (${ov.scopes.category.withDemand} of ${ov.scopes.category.prompts} measured)` : "Broad questions written from the category name alone"}
            s={ov.scopes.category}
            brandName={ov.brandName}
            href={`${base}?range=${rangeDays}&scope=category`}
            empty={
              <div className="grid gap-3 justify-items-start">
                <p className="text-[13px] text-ink-2">No category questions yet. Niche questions use your own wording, so they tend to put you first. Category questions show who AIs name when someone shops the market.</p>
                <form action={writeCategory}>
                  <SubmitButton size="sm" pendingText="Writing">
                    Write category questions
                  </SubmitButton>
                </form>
              </div>
            }
          />
        </div>
      )}

      <div className="mt-6 grid xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)] gap-4">
        <Panel title="Visibility over time" meta="Share of in-scope answers naming each company, per day (UTC)">
          <TrendChart data={ov.trend} series={ov.companies.map((c) => ({ key: c.key, name: c.name, isBrand: c.isBrand }))} marks={marks} />
        </Panel>
        <Panel title="Leaderboard" meta={`${ov.window.inScope} answers, ${b.companiesNamed} companies named`} pad={false}>
          <ol className="divide-y divide-line">
            {ov.leaderboard.map((l) => (
              <li key={l.key} className="px-4 py-2.5 grid grid-cols-[20px_1fr_auto] items-center gap-3">
                <span className="font-mono text-[12px] text-ink-3 tnum">{l.rank ?? "–"}</span>
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="flex items-baseline gap-2 min-w-0">
                      {l.tracked ? (
                        <Link href={answersHref(`&company=${l.key}`)} className={`truncate hover:underline underline-offset-4 ${l.isBrand ? "font-medium hl" : ""}`}>
                          {l.name}
                        </Link>
                      ) : (
                        <Link href={`${base}/competitors`} className="truncate text-ink-2 hover:underline underline-offset-4" title="Named in answers but not tracked. Track it to label its stance and citations.">
                          {l.name}
                        </Link>
                      )}
                      {!l.tracked && <Tag>Not tracked</Tag>}
                    </span>
                    <span className="text-[12px] text-ink-3 tnum shrink-0" title={METRIC_DEFINITIONS.prominence}>
                      {l.prominence != null && l.mentions ? `prominence ${fmtPct(l.prominence)}` : ""}
                    </span>
                  </div>
                  <div className="mt-1.5">
                    <Bar pct={l.visibility.pct} tone={l.isBrand ? "accent" : "neutral"} />
                  </div>
                </div>
                <div className="text-right w-[92px]">
                  <Rate f={l.visibility} />
                </div>
              </li>
            ))}
          </ol>
          {leader && !leader.isBrand && (
            <p className="px-4 py-3 border-t border-line text-[12px] text-ink-2">
              {leader.name} leads{leader.tracked ? "" : " and is not tracked"}; {ov.brandName} ranks {b.rank ?? "n/a"} of {b.companiesNamed} companies named, in {b.visibility.num} of {b.visibility.den} answers.
            </p>
          )}
        </Panel>
      </div>

      <div className={`mt-4 grid gap-4 ${pulse.length ? "xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]" : ""}`}>
        <Panel title="By engine" meta="Each engine's answers are collected the same way every scan" pad={false}>
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Engine</th>
                  <th className="num">Visibility</th>
                  <th className="num">Citation share</th>
                  <th className="num">Prominence</th>
                  <th className="num">Rank</th>
                  <th className="num">Answers</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {ov.providerBreakdown.map((p) => (
                  <tr key={p.platform}>
                    <td>
                      <Link href={`${base}?range=${rangeDays}&platform=${p.platform}`} className="hover:underline underline-offset-4">
                        {platformInfo(p.platform).label}
                      </Link>
                      <div className="text-[11px] text-ink-3">{project.isDemo ? "Demo engine" : platformInfo(p.platform, resolveEngineModel(p.platform, project.engineModels)).method}</div>
                    </td>
                    <td className="num">
                      <Rate f={p.visibility} />
                    </td>
                    <td className="num">
                      <Rate f={p.citationShare} />
                    </td>
                    <td className="num tnum">{fmtPct(p.prominence)}</td>
                    <td className="num tnum">{p.rank ?? "n/a"}</td>
                    <td className="num tnum">
                      {p.answerCount}
                      {p.failed ? <span className="text-neg">, {p.failed} failed</span> : null}
                    </td>
                    <td title={p.statusReason ?? undefined}>
                      <Status tone={p.status === "active" ? "green" : p.status === "degraded" ? "red" : "gray"}>{p.status === "active" ? "Active" : p.status === "degraded" ? "Degraded" : "Pending"}</Status>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        {pulse.length > 0 && (
          <Panel title="Recent activity" pad={false}>
            <ul className="py-2">
              {pulse.map((n) => (
                <li key={n.id} className="px-4 py-1.5 flex items-baseline justify-between gap-3 text-[12px]">
                  {n.href ? (
                    <Link href={n.href} className="truncate text-ink-2 hover:text-ink">
                      {n.title}: {n.message}
                    </Link>
                  ) : (
                    <span className="truncate text-ink-2">{n.title}</span>
                  )}
                  <span className="text-ink-3 shrink-0 tnum">{fmtAgo(n.createdAt)}</span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>

      <div className="mt-4 grid xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)] gap-4">
        <Panel title="Rankings by topic" meta={`Weakest first. ${ov.brandName} ranks first in ${ov.topicRankings.filter((t) => t.brandRank === 1).length} of ${ov.topicRankings.length} topics`} pad={false}>
          {ov.topicRankings.length ? (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Topic</th>
                    <th className="num">{ov.brandName}</th>
                    <th className="num">Rank</th>
                    <th>Leader</th>
                    <th className="num">Answers</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {topics.map((t) => {
                    const brand = t.brand;
                    const lead = t.ranked[0];
                    return (
                      <tr key={t.topic}>
                        <td>
                          <Link href={`${base}?range=${rangeDays}&topic=${encodeURIComponent(t.topic)}`} className="hover:underline underline-offset-4">
                            {t.topic}
                          </Link>
                          <span className="text-[12px] text-ink-3"> {t.prompts} prompts</span>
                        </td>
                        <td className="num">
                          <Rate f={brand.visibility} />
                        </td>
                        <td className="num tnum">{t.brandRank}</td>
                        <td>
                          {lead.isBrand ? (
                            <span className="text-[13px] font-medium hl">{lead.name}</span>
                          ) : (
                            <span className="text-[13px]">
                              {lead.name} <span className="text-ink-3 tnum">{fmtPct(lead.visibility.pct)}</span>
                              {!lead.tracked && <span className="text-[11px] text-ink-3"> not tracked</span>}
                            </span>
                          )}
                        </td>
                        <td className="num tnum">{t.answers}</td>
                        <td className="text-right">
                          <Link href={`${base}/plan?topic=${encodeURIComponent(t.topic)}`} className="text-[12px] text-ink-2 hover:text-ink hover:underline underline-offset-4 whitespace-nowrap mr-3">
                            Plan
                          </Link>
                          <Link href={`${base}/prompts?topic=${encodeURIComponent(t.topic)}`} className="text-[12px] text-ink-2 hover:text-ink hover:underline underline-offset-4 whitespace-nowrap">
                            Prompts
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-4 py-6 text-[13px] text-ink-2">No scored answers in this period.</p>
          )}
        </Panel>
        <Panel title="By buyer intent" meta="Commercial questions are reported apart from awareness">
          <ul className="grid gap-3">
            {ov.intents
              .sort((a, b) => (b.visibility.den ?? 0) - (a.visibility.den ?? 0))
              .map((i) => (
                <li key={i.intent} className="grid gap-1.5">
                  <div className="flex items-baseline justify-between text-[13px]">
                    <span className="flex items-center gap-2">
                      {INTENT_LABEL[i.intent] ?? i.intent}
                      {(i.intent === "purchase" || i.intent === "comparison") && <Tag>Commercial</Tag>}
                    </span>
                    <Rate f={i.visibility} />
                  </div>
                  <Bar pct={i.visibility.pct} tone="accent" />
                </li>
              ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}

type ScopeStats = Awaited<ReturnType<typeof overview>>["scopes"]["niche"];

function ScopeCard({ title, body, s: st, brandName, href, empty }: { title: string; body: string; s: ScopeStats; brandName: string; href: string; empty?: React.ReactNode }) {
  const vis = st.weightedVisibility ?? st.visibility.pct;
  return (
    <Panel title={title} meta={st.prompts ? `${st.prompts} questions` : undefined}>
      <p className="text-[12px] text-ink-3 -mt-1 mb-3">{body}</p>
      {!st.answers ? (
        (empty ?? <p className="text-[13px] text-ink-2">No answers to these questions in this period.</p>)
      ) : (
        <div className="grid grid-cols-3 gap-4">
          <div>
            <p className="text-[12px] text-ink-3">Visibility</p>
            <Link href={href} className="text-[22px] leading-none font-medium tnum hover:underline underline-offset-4 inline-block mt-1.5">
              {fmtPct(vis, 1)}
            </Link>
            {st.weightedVisibility != null && <p className="text-[11px] text-ink-3 mt-1 tnum">{fmtPct(st.visibility.pct)} unweighted</p>}
          </div>
          <div>
            <p className="text-[12px] text-ink-3">Rank</p>
            <p className="text-[22px] leading-none font-medium tnum mt-1.5">{st.rank ?? "n/a"}</p>
            <p className="text-[11px] text-ink-3 mt-1 tnum">prominence {fmtPct(st.prominence)}</p>
          </div>
          <div className="min-w-0">
            <p className="text-[12px] text-ink-3">Named most</p>
            {st.leader ? (
              <>
                <p className={`text-[14px] mt-1.5 truncate ${st.leader.isBrand ? "font-medium hl" : ""}`}>{st.leader.isBrand ? brandName : st.leader.name}</p>
                <p className="text-[11px] text-ink-3 mt-1 tnum">
                  {fmtPct(st.leader.visibility.pct)} of answers{!st.leader.tracked ? ", not tracked" : ""}
                </p>
              </>
            ) : (
              <p className="text-[13px] text-ink-3 mt-1.5">Nobody</p>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}

const INTENT_LABEL: Record<string, string> = { purchase: "Purchase", comparison: "Comparison", alternatives: "Alternatives", use_case: "Use case", awareness: "Awareness" };
