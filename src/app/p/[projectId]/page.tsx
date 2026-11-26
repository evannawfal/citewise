import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { overview, METRIC_DEFINITIONS } from "@/lib/metrics";
import { platformInfo } from "@/lib/platforms";
import { Bar, Delta, Empty, Fraction, Notice, PageHeader, Panel, Rate, Stat, Status, Tag, ButtonLink, fmtAgo, fmtPct } from "@/components/ui";
import { TrendChart } from "@/components/trend-chart";
import { FilterBar } from "@/components/filters";
import { Flash } from "@/components/flash";

export const metadata = { title: "Overview" };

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
  const ov = await overview(projectId, { rangeDays, platform: sp.platform, topic: sp.topic });
  const db = await getDb();
  const [pulse, topActions] = await Promise.all([
    db.select().from(s.notifications).where(eq(s.notifications.projectId, projectId)).orderBy(desc(s.notifications.createdAt)).limit(6),
    db.select().from(s.actions).where(and(eq(s.actions.projectId, projectId), eq(s.actions.status, "suggested"))).orderBy(s.actions.rank).limit(4),
  ]);
  const base = `/p/${projectId}`;
  const answersHref = (extra: string) => `${base}/answers?range=${rangeDays}${sp.platform ? `&platform=${sp.platform}` : ""}${sp.topic ? `&topic=${encodeURIComponent(sp.topic)}` : ""}${extra}`;
  const engines = [...new Set(ov.providerBreakdown.filter((p) => p.answerCount > 0).map((p) => platformInfo(p.platform).label))];
  const b = ov.brand;
  const leader = ov.leaderboard[0];
  const run = ov.latestRun;
  const runFailed = run && (run.status === "partial" || run.status === "failed");

  if (!ov.window.answerCount && !run) {
    return (
      <>
        <PageHeader title="Overview" />
        <Panel>
          <Empty
            title="No answers yet"
            body={<>The first scan asks every tracked prompt on each connected engine. Results appear here as answers come in.</>}
            action={<ButtonLink href={`${base}/runs`} variant="primary">Go to scans</ButtonLink>}
          />
        </Panel>
      </>
    );
  }

  return (
    <>
      <Flash sp={sp} />
      <PageHeader
        title="Overview"
        sub={
          <>
            How often {ov.brandName} appears when buyers ask AI assistants, across {engines.length ? engines.join(", ") : "no engines yet"}. Unbranded prompts only; failed calls are excluded.
          </>
        }
      />
      <FilterBar
        base={base}
        params={sp}
        groups={[
          { key: "range", label: "Period", options: RANGES, defaultValue: "30" },
          { key: "platform", label: "Engine", allLabel: "All engines", options: ov.providerBreakdown.filter((p) => p.answerCount).map((p) => ({ value: p.platform, label: platformInfo(p.platform).short })) },
        ]}
      />
      {runFailed && (
        <div className="mb-4">
          <Notice tone="warn">
            Latest scan {run.status === "failed" ? "failed" : "is partial"}: some calls failed after three retries. They are excluded from every number below, not counted as absences.{" "}
            <Link href={`${base}/runs`} className="underline underline-offset-2">
              See the scan
            </Link>
          </Notice>
        </div>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <Stat label="Visibility" value={fmtPct(b.visibility.pct, 1)} sub={<Link href={answersHref("&company=brand")} className="hover:underline underline-offset-4"><Fraction f={b.visibility} /></Link>} foot={<Delta value={b.visibilityDelta} compare={`vs prior ${rangeDays} days`} />} />
        <Stat label="Recommended" value={fmtPct(b.recommendation.pct, 1)} sub={<Link href={answersHref("&company=brand&stance=recommended")} className="hover:underline underline-offset-4"><Fraction f={b.recommendation} /></Link>} foot={<Delta value={b.recommendationDelta} compare={`vs prior ${rangeDays} days`} />} />
        <Stat label="Citation share" value={fmtPct(b.citationShare.pct, 1)} sub={<Link href={answersHref("&cited=owned")} className="hover:underline underline-offset-4"><Fraction f={b.citationShare} /></Link>} foot={<Delta value={b.citationShareDelta} compare={`vs prior ${rangeDays} days`} />} />
        <Stat
          label="Average position"
          value={b.averagePosition != null ? b.averagePosition.toFixed(1) : "n/a"}
          sub={<span className="font-mono text-[12px] text-ink-3">{b.positionSamples} lists</span>}
          foot={<Delta value={b.positionDelta} unit="places" invert compare={`vs prior ${rangeDays} days`} />}
        />
      </div>
      <p className="mt-2 text-[12px] text-ink-3">
        {ov.window.inScope.toLocaleString()} in-scope answers from {ov.promptsMeasured} prompts; {ov.window.failed} failed calls excluded.{b.visibilityDelta == null ? ` No earlier ${rangeDays}-day period to compare yet.` : ""} Question coverage {fmtPct(b.coverage.pct)} <Fraction f={b.coverage} />.{" "}
        <span title={Object.values(METRIC_DEFINITIONS).join("\n")} className="underline decoration-dotted underline-offset-2 cursor-help">
          How these are counted
        </span>
      </p>

      <div className="mt-6 grid xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)] gap-4">
        <Panel title="Visibility over time" meta="Share of in-scope answers naming each company, per day (UTC)">
          <TrendChart data={ov.trend} series={ov.companies.map((c) => ({ key: c.key, name: c.name, isBrand: c.isBrand }))} />
        </Panel>
        <Panel title="Leaderboard" meta={`${ov.window.inScope} answers`} pad={false}>
          <ol className="divide-y divide-line">
            {ov.leaderboard.map((l) => (
              <li key={l.key} className="px-4 py-2.5 grid grid-cols-[20px_1fr_auto] items-center gap-3">
                <span className="font-mono text-[12px] text-ink-3 tnum">{l.rank ?? "–"}</span>
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <Link href={answersHref(`&company=${l.key}`)} className={`truncate hover:underline underline-offset-4 ${l.isBrand ? "font-medium" : ""}`}>
                      {l.name}
                    </Link>
                    <span className="text-[12px] text-ink-3 tnum shrink-0">{l.averagePosition != null ? `pos ${l.averagePosition.toFixed(1)}` : ""}</span>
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
              {leader.name} leads; {ov.brandName} is named in {b.visibility.num} of {b.visibility.den} answers.
            </p>
          )}
        </Panel>
      </div>

      <div className="mt-4 grid xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)] gap-4">
        <Panel title="By engine" meta="Each engine's answers are collected the same way every scan" pad={false}>
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Engine</th>
                  <th className="num">Visibility</th>
                  <th className="num">Citation share</th>
                  <th className="num">Avg position</th>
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
                      <div className="text-[11px] text-ink-3">{project.isDemo ? "Demo engine" : platformInfo(p.platform).method}</div>
                    </td>
                    <td className="num">
                      <Rate f={p.visibility} />
                    </td>
                    <td className="num">
                      <Rate f={p.citationShare} />
                    </td>
                    <td className="num tnum">{p.averagePosition != null ? p.averagePosition.toFixed(1) : "n/a"}</td>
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

        <Panel title="Next up" meta="Top of the plan" actions={<Link href={`${base}/plan`} className="text-[12px] text-ink-2 hover:text-ink">Open plan</Link>} pad={false}>
          {topActions.length ? (
            <ul className="divide-y divide-line">
              {topActions.map((a) => (
                <li key={a.id} className="px-4 py-2.5">
                  <Link href={`${base}/plan/${a.id}`} className="text-[13px] hover:underline underline-offset-4 line-clamp-2">
                    {a.title}
                  </Link>
                  <p className="text-[12px] text-ink-3 mt-0.5 line-clamp-1">{a.why}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-[13px] text-ink-2">The plan appears after the first research run finishes.</p>
          )}
          {pulse.length > 0 && (
            <div className="border-t border-line">
              <p className="px-4 pt-3 text-[12px] text-ink-3">Recent activity</p>
              <ul className="pb-2">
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
            </div>
          )}
        </Panel>
      </div>

      <div className="mt-4 grid xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)] gap-4">
        <Panel title="Rankings by topic" meta={`${ov.brandName} ranks first in ${ov.topicRankings.filter((t) => t.brandRank === 1).length} of ${ov.topicRankings.length} topics`} pad={false}>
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
                  </tr>
                </thead>
                <tbody>
                  {ov.topicRankings.map((t) => {
                    const brand = t.ranked.find((r) => r.isBrand)!;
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
                            <span className="text-[13px] text-accent-ink font-medium">{lead.name}</span>
                          ) : (
                            <span className="text-[13px]">
                              {lead.name} <span className="text-ink-3 tnum">{fmtPct(lead.visibility.pct)}</span>
                            </span>
                          )}
                        </td>
                        <td className="num tnum">{t.answers}</td>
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

const INTENT_LABEL: Record<string, string> = { purchase: "Purchase", comparison: "Comparison", alternatives: "Alternatives", use_case: "Use case", awareness: "Awareness" };
