import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { overview } from "@/lib/metrics";
import { Empty, PageHeader, Panel, Rate, inputClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { RunFirstScan } from "@/components/run-first-scan";
import { competitorAction } from "../actions";

export const metadata = { title: "Competitors" };

export default async function Competitors({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { project } = await requireProject(projectId);
  const db = await getDb();
  const [all, ov] = await Promise.all([db.select().from(s.competitors).where(eq(s.competitors.projectId, projectId)).orderBy(desc(s.competitors.seenCount)), overview(projectId, { rangeDays: 30 })]);
  const act = competitorAction.bind(null, projectId);
  const suggested = all.filter((c) => c.status === "suggested");
  const excluded = all.filter((c) => c.status === "excluded");
  const stats = new Map(ov.leaderboard.map((l) => [l.key, l]));

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Competitors" sub="Compared on the same prompts, engines and period, against every company the answers name. Changing names or domains re-runs the analyzer on stored answers at no API cost." />
      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
        <Panel title="Compared" meta="Last 30 days" pad={false}>
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th className="num">Visibility</th>
                  <th className="num">Recommended</th>
                  <th className="num">Citation share</th>
                  <th className="num">Avg place</th>
                  <th>Matching</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {ov.leaderboard.map((l) => {
                  const c = all.find((x) => x.id === l.key);
                  return (
                    <tr key={l.key}>
                      <td>
                        <Link href={`/p/${projectId}/answers?company=${l.key}`} className={`hover:underline underline-offset-4 ${l.isBrand ? "font-medium hl" : ""}`}>
                          {l.name}
                        </Link>
                        {l.isBrand && <span className="text-[12px] text-ink-3"> (you)</span>}
                        {!l.tracked && <span className="text-[12px] text-ink-3"> not tracked</span>}
                      </td>
                      <td className="num">
                        <Rate f={l.visibility} />
                      </td>
                      <td className="num">{l.tracked ? <Rate f={l.recommendation} /> : <span className="text-ink-3">–</span>}</td>
                      <td className="num">{l.tracked ? <Rate f={l.citationShare} /> : <span className="text-ink-3">–</span>}</td>
                      <td className="num tnum">{l.averagePosition != null ? l.averagePosition.toFixed(1) : "n/a"}</td>
                      <td className="min-w-[280px]">
                        {c && !l.tracked ? (
                          <form action={act} className="flex gap-1.5">
                            <input type="hidden" name="name" value={c.name} />
                            <input type="hidden" name="status" value="tracked" />
                            <input name="domain" placeholder="domain.com" className={inputClass + " h-7 text-[12px]"} aria-label={`${c.name} domain`} />
                            <SubmitButton size="sm">Track</SubmitButton>
                          </form>
                        ) : c ? (
                          <form action={act} className="flex gap-1.5">
                            <input type="hidden" name="name" value={c.name} />
                            <input type="hidden" name="status" value="tracked" />
                            <input name="domain" defaultValue={c.domain ?? ""} placeholder="domain.com" className={inputClass + " h-7 text-[12px]"} aria-label={`${c.name} domain`} />
                            <input name="aliases" defaultValue={c.aliases.join(", ")} placeholder="Other names" className={inputClass + " h-7 text-[12px]"} aria-label={`${c.name} other names`} />
                            <SubmitButton size="sm" variant="ghost">
                              Save
                            </SubmitButton>
                          </form>
                        ) : (
                          <Link href={`/p/${projectId}/settings`} className="text-[12px] text-ink-2 hover:text-ink">
                            Edit brand names in Settings
                          </Link>
                        )}
                      </td>
                      <td>
                        {c && (
                          <form action={act}>
                            <input type="hidden" name="name" value={c.name} />
                            <input type="hidden" name="status" value="excluded" />
                            <SubmitButton size="sm" variant="ghost" confirm={l.tracked ? `Stop comparing against ${c.name}?` : `Exclude ${c.name}? It will no longer take places in rankings.`}>
                              {l.tracked ? "Remove" : "Exclude"}
                            </SubmitButton>
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!stats.size && <Empty title="No answers yet" body="Comparison appears after the first scan." action={<RunFirstScan projectId={projectId} project={project} />} />}
        </Panel>

        <div className="grid gap-4">
          <Panel title="Add a competitor">
            <form action={act} className="grid gap-2">
              <input type="hidden" name="status" value="tracked" />
              <input name="name" required placeholder="Company name" className={inputClass} />
              <input name="domain" placeholder="domain.com" className={inputClass} />
              <input name="aliases" placeholder="Other names, comma separated" className={inputClass} />
              <div className="flex justify-end">
                <SubmitButton variant="primary" pendingText="Re-analyzing">
                  Add
                </SubmitButton>
              </div>
            </form>
          </Panel>
          <Panel title="Found in answers" meta={suggested.length ? `${suggested.length} untracked` : undefined} pad={false}>
            {suggested.length ? (
              <ul className="divide-y divide-line">
                {suggested.slice(0, 20).map((c) => (
                  <li key={c.id} className="px-4 py-2 flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span className="text-[13px] truncate block">{c.name}</span>
                      <span className="text-[12px] text-ink-3 tnum">named in {c.seenCount} answers</span>
                    </span>
                    <span className="flex gap-1">
                      <form action={act}>
                        <input type="hidden" name="name" value={c.name} />
                        <input type="hidden" name="status" value="tracked" />
                        <SubmitButton size="sm">Track</SubmitButton>
                      </form>
                      <form action={act}>
                        <input type="hidden" name="name" value={c.name} />
                        <input type="hidden" name="status" value="excluded" />
                        <SubmitButton size="sm" variant="ghost">
                          Exclude
                        </SubmitButton>
                      </form>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-4 text-[13px] text-ink-2">Companies that answers name and you do not track appear here. They take places in rankings either way; track one to label its stance and citations.</p>
            )}
          </Panel>
          {excluded.length > 0 && (
            <Panel title="Excluded" pad={false}>
              <ul className="divide-y divide-line">
                {excluded.map((c) => (
                  <li key={c.id} className="px-4 h-10 flex items-center justify-between text-[13px]">
                    <span className="text-ink-2">{c.name}</span>
                    <form action={act}>
                      <input type="hidden" name="name" value={c.name} />
                      <input type="hidden" name="status" value="suggested" />
                      <SubmitButton size="sm" variant="ghost">
                        Restore
                      </SubmitButton>
                    </form>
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
