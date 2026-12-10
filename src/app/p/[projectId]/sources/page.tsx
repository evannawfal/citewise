import Link from "next/link";
import { requireProject } from "@/lib/auth";
import { sourcesAnalytics } from "@/lib/metrics";
import { SOURCE_LABEL } from "@/lib/analyzer/urls";
import { platformInfo } from "@/lib/platforms";
import { Bar, Empty, PageHeader, Panel, Rate, Tag, fmtPct } from "@/components/ui";
import { FilterBar } from "@/components/filters";
import { RunFirstScan } from "@/components/run-first-scan";

export const metadata = { title: "Sources" };

export default async function Sources({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { project } = await requireProject(projectId);
  const rangeDays = Number(sp.range ?? 30) || 30;
  const src = await sourcesAnalytics(projectId, { rangeDays, platform: sp.platform });
  const domains = src.domains.filter((d) => !sp.type || d.type === sp.type);
  const base = `/p/${projectId}/sources`;

  return (
    <>
      <PageHeader
        title="Sources"
        sub={`The sites AI answers cite, read only from each engine's structured citation data. ${src.noCitationData} answers came back with no citation data and are left out rather than counted as zero.`}
      />
      <FilterBar
        base={base}
        params={sp}
        groups={[
          { key: "range", label: "Period", options: [{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }], defaultValue: "30" },
          { key: "platform", label: "Engine", allLabel: "All engines", options: project.platforms.map((p) => ({ value: p, label: platformInfo(p).short })) },
          { key: "type", label: "Type", allLabel: "All types", options: src.byType.map((t) => ({ value: t.type, label: SOURCE_LABEL[t.type] })) },
        ]}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <Panel title="Most cited sites" meta={`${src.totalUrls.toLocaleString()} cited URLs in ${src.withCitationData.toLocaleString()} answers with citation data`} pad={false}>
          {domains.length ? (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Site</th>
                    <th>Type</th>
                    <th className="num">Answers citing</th>
                    <th className="num">Share of cited URLs</th>
                    <th>Top pages</th>
                  </tr>
                </thead>
                <tbody>
                  {domains.slice(0, 100).map((d) => (
                    <tr key={d.domain}>
                      <td>
                        <Link href={`/p/${projectId}/answers?cited=${encodeURIComponent(d.domain)}&range=${rangeDays}`} className={`hover:underline underline-offset-4 ${d.type === "owned" ? "font-medium hl" : ""}`}>
                          {d.domain}
                        </Link>
                      </td>
                      <td>
                        <Tag>{d.competitor ? `Competitor: ${d.competitor}` : SOURCE_LABEL[d.type]}</Tag>
                      </td>
                      <td className="num">
                        <Rate f={d.answerShare} />
                      </td>
                      <td className="num">
                        <Rate f={d.urlShare} />
                      </td>
                      <td className="max-w-[320px]">
                        <details>
                          <summary className="cursor-pointer text-[12px] text-ink-2">{d.topUrls.length} pages</summary>
                          <ul className="mt-1 grid gap-1">
                            {d.topUrls.map((u) => (
                              <li key={u.url} className="text-[12px] flex gap-2">
                                <span className="font-mono text-ink-3 tnum">{u.count}</span>
                                <a href={u.url} target="_blank" rel="noreferrer" className="truncate hover:underline" title={u.url}>
                                  {u.title || u.url}
                                </a>
                              </li>
                            ))}
                          </ul>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No citations in this period" body="Citations appear once answers with web search come in." action={<RunFirstScan projectId={projectId} project={project} />} />
          )}
        </Panel>

        <div className="grid gap-4">
          <Panel title="By source type" meta="Share of all cited URLs">
            <ul className="grid gap-3">
              {src.byType.map((t) => (
                <li key={t.type} className="grid gap-1.5">
                  <div className="flex items-baseline justify-between text-[13px]">
                    <Link href={`${base}?type=${t.type}&range=${rangeDays}`} className="hover:underline underline-offset-4">
                      {SOURCE_LABEL[t.type]}
                    </Link>
                    <span className="tnum">
                      {fmtPct(t.share.pct)} <span className="font-mono text-[12px] text-ink-3">{t.citations}</span>
                    </span>
                  </div>
                  <Bar pct={t.share.pct} tone={t.type === "owned" ? "accent" : "neutral"} />
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Your pages AI cites" meta={project.domain} pad={false}>
            {src.ownedPages.length ? (
              <ul className="divide-y divide-line">
                {src.ownedPages.map((p) => (
                  <li key={p.url} className="px-4 py-2 flex items-baseline justify-between gap-3">
                    <a href={p.url} target="_blank" rel="noreferrer" className="text-[13px] truncate hover:underline" title={p.url}>
                      {p.url.replace(/^https?:\/\//, "")}
                    </a>
                    <span className="font-mono text-[12px] text-ink-3 tnum shrink-0">{p.answers} answers</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-4 text-[13px] text-ink-2">No page on {project.domain} was cited in this period.</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
