import { desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { sourcesAnalytics } from "@/lib/metrics";
import { normalizeUrl } from "@/lib/analyzer/urls";
import { Empty, PageHeader, Panel, Status, Tag, fmtAgo } from "@/components/ui";
import { FilterBar } from "@/components/filters";
import { RunFirstScan } from "@/components/run-first-scan";

export const metadata = { title: "Pages" };

export default async function Pages({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { project } = await requireProject(projectId);
  const db = await getDb();
  const [pages, src, [research]] = await Promise.all([
    db.select().from(s.pages).where(eq(s.pages.projectId, projectId)),
    sourcesAnalytics(projectId, { rangeDays: 90 }),
    db.select().from(s.researchRuns).where(eq(s.researchRuns.projectId, projectId)).orderBy(desc(s.researchRuns.createdAt)).limit(1),
  ]);
  const cited = new Map(src.ownedPages.map((p) => [normalizeUrl(p.url), p]));
  const rows = pages
    .filter((p) => p.owned)
    .map((p) => ({ ...p, cite: cited.get(p.url) ?? null }))
    .filter((p) => (sp.show === "cited" ? p.cite : sp.show === "uncited" ? !p.cite : true))
    .sort((a, b) => (b.cite?.answers ?? 0) - (a.cite?.answers ?? 0) || a.url.localeCompare(b.url));
  const citedCount = pages.filter((p) => p.owned && cited.has(p.url)).length;
  const technical = research?.report?.technical ?? [];

  return (
    <>
      <PageHeader
        title="Pages"
        sub={`Pages on ${project.domain}. A page found in the sitemap is only discovered; "cited" means an AI answer linked to it in the last 90 days.`}
      />
      <FilterBar
        base={`/p/${projectId}/pages`}
        params={sp}
        groups={[{ key: "show", label: "Show", allLabel: "All pages", options: [{ value: "cited", label: `Cited (${citedCount})` }, { value: "uncited", label: "Never cited" }] }]}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <Panel title={`${rows.length} pages`} pad={false}>
          {rows.length ? (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Page</th>
                    <th>Found via</th>
                    <th className="num">Cited in</th>
                    <th className="num">Words</th>
                    <th>Structured data</th>
                    <th>Checked</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 300).map((p) => (
                    <tr key={p.id}>
                      <td className="max-w-[420px]">
                        <a href={p.url} target="_blank" rel="noreferrer" className="hover:underline underline-offset-4 inline-block min-w-[200px] break-all">
                          {p.url.replace(/^https?:\/\//, "")}
                        </a>
                        {p.title && <div className="text-[12px] text-ink-3 truncate">{p.title}</div>}
                      </td>
                      <td>
                        <Tag>{p.discoveredVia === "sitemap" ? "Sitemap" : p.discoveredVia === "citation" ? "AI citation" : p.discoveredVia === "crawl" ? "Crawl" : "Action"}</Tag>
                      </td>
                      <td className="num tnum">{p.cite ? `${p.cite.answers} answers` : <span className="text-ink-3">Not cited</span>}</td>
                      <td className="num tnum">{p.wordCount != null ? p.wordCount.toLocaleString() : "–"}</td>
                      <td className="text-[12px] text-ink-2">{p.schemaTypes?.length ? p.schemaTypes.join(", ") : p.fetchedAt ? <span className="text-ink-3">None</span> : "–"}</td>
                      <td className="text-[12px] text-ink-3 whitespace-nowrap">
                        {p.fetchedAt ? (
                          <span>
                            {p.httpStatus && p.httpStatus >= 400 ? <Status tone="red">HTTP {p.httpStatus}</Status> : p.indexable === false ? <Status tone="red">noindex</Status> : null} {fmtAgo(p.fetchedAt)}
                          </span>
                        ) : (
                          "Not fetched"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No pages yet" body="Research reads your sitemap and the pages AI cites. Pages appear after the first research run, which starts when the first scan finishes." action={<RunFirstScan projectId={projectId} project={project} />} />
          )}
        </Panel>
        <Panel title="Site checks" meta={research?.finishedAt ? `From research ${fmtAgo(research.finishedAt)}` : undefined} pad={false}>
          {technical.length ? (
            <ul className="divide-y divide-line">
              {technical.map((c) => (
                <li key={c.id} className="px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px]">{c.label}</span>
                    <Status tone={c.status === "fine" ? "green" : c.status === "fix" ? "red" : "gray"}>{c.status === "fine" ? "Fine" : c.status === "fix" ? "Fix" : "Unknown"}</Status>
                  </div>
                  <p className="text-[12px] text-ink-2 mt-0.5">{c.detail}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-4 text-[13px] text-ink-2">Checks run with research: robots.txt rules for AI crawlers, sitemap, llms.txt, structured data and whether pages read without JavaScript.</p>
          )}
        </Panel>
      </div>
    </>
  );
}
