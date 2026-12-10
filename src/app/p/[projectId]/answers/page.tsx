import Link from "next/link";
import { eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { listAnswers, PAGE_SIZE } from "@/lib/data/answers";
import { loadProjectContext } from "@/lib/data/context";
import { platformInfo } from "@/lib/platforms";
import { Empty, PageHeader, Panel, Status, fmtDate, inputClass } from "@/components/ui";
import { FilterBar } from "@/components/filters";

export const metadata = { title: "Answers" };

const STANCE_TONE = { recommended: "green", neutral: "gray", negative: "red" } as const;

export default async function Answers({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { project } = await requireProject(projectId);
  const ctx = await loadProjectContext(projectId);
  const db = await getDb();
  const range = sp.range ? Number(sp.range) : undefined;
  const page = Number(sp.page ?? 1) || 1;
  const res = await listAnswers(projectId, { ...sp, range, page });
  const promptText = sp.prompt ? (await db.select({ t: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(eq(s.prompts.id, sp.prompt)))[0]?.t : null;
  const base = `/p/${projectId}/answers`;
  const qs = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) q.set(k, v);
    return `${base}?${q}`;
  };
  const companies = [{ key: "brand", name: ctx.brand.name }, ...ctx.tracked.map((c) => ({ key: c.id, name: c.name }))];
  const pages = Math.max(1, Math.ceil(res.total / PAGE_SIZE));
  const activeLabels = [
    promptText && `Prompt: "${promptText}"`,
    sp.company && `Names ${ctx.nameOf(sp.company)}`,
    sp.you === "absent" && `${ctx.brand.name} is not named`,
    sp.stance && `Stance: ${sp.stance}`,
    sp.cited && (sp.cited === "owned" ? `Cites ${ctx.ownedDomain}` : `Cites ${sp.cited}`),
    sp.topic && `Topic: ${sp.topic}`,
    sp.run && `Scan ${sp.run.slice(-6)}`,
  ].filter(Boolean);

  return (
    <>
      <PageHeader title="Answers" sub="Every answer exactly as the engine returned it. Open one to see the labels, citations and the call record behind each number." />
      <FilterBar
        base={base}
        params={sp}
        groups={[
          { key: "range", label: "Period", allLabel: "All time", options: [{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }] },
          { key: "platform", label: "Engine", allLabel: "All engines", options: project.platforms.map((p) => ({ value: p, label: platformInfo(p).short })) },
          { key: "company", label: "Names", allLabel: "Any company", options: companies.map((c) => ({ value: c.key, label: c.name })) },
          { key: "you", label: "You", allLabel: "Named or not", options: [{ value: "absent", label: "You are not named" }] },
          { key: "status", label: "Outcome", allLabel: "Any outcome", options: [{ value: "failed", label: "Failed calls" }] },
        ]}
      />
      {activeLabels.length > 0 && (
        <p className="-mt-3 mb-4 text-[12px] text-ink-2">
          {activeLabels.join(", ")}.{" "}
          <Link href={base} className="underline underline-offset-2 text-ink-3 hover:text-ink">
            Clear
          </Link>
        </p>
      )}
      <Panel
        title={`${res.total.toLocaleString()} answers`}
        meta={sp.company || sp.cited || sp.you ? "Scored prompts only, matching the metric you came from" : undefined}
        actions={
          <form action={base} className="flex gap-2">
            {Object.entries(sp)
              .filter(([k, v]) => v && k !== "q" && k !== "page")
              .map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
            <input name="q" defaultValue={sp.q} placeholder="Search text" className={inputClass + " h-7 w-[200px] text-[12px]"} aria-label="Search answers" />
          </form>
        }
        pad={false}
      >
        {res.rows.length ? (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Prompt</th>
                  <th>Engine</th>
                  <th>{ctx.brand.name}</th>
                  <th>Also named</th>
                  <th className="num">Citations</th>
                  <th>Observed (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {res.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="max-w-[380px]">
                      <Link href={`${base}/${r.id}`} className="hover:underline underline-offset-4 line-clamp-2">
                        {r.prompt}
                      </Link>
                      <span className="text-[12px] text-ink-3">
                        {r.topic}
                        {!r.scored && ", not scored"}
                      </span>
                    </td>
                    <td className="text-[13px] whitespace-nowrap">{platformInfo(r.platform).short}</td>
                    <td className="whitespace-nowrap">
                      {r.status === "failed" ? (
                        <Status tone="red">Call failed</Status>
                      ) : r.brand ? (
                        <Status tone={STANCE_TONE[r.brand.stance as keyof typeof STANCE_TONE] ?? "gray"}>
                          {r.brand.stance === "recommended" ? "Recommended" : r.brand.stance === "negative" ? "Negative" : "Named"}
                          {r.brand.listRank ? `, #${r.brand.listRank}` : ""}
                        </Status>
                      ) : (
                        <span className="text-[12px] text-ink-3">Not named</span>
                      )}
                    </td>
                    <td className="text-[13px] text-ink-2 max-w-[260px]">
                      {r.status === "failed" ? (
                        <span className="text-[12px] text-ink-3 truncate block">{r.error}</span>
                      ) : r.rivals.length ? (
                        <>
                          <span className="block truncate" title={r.rivals.map((c) => c.name).join(", ")}>
                            {r.rivals.slice(0, 3).map((c, i) => (
                              <span key={c.name} className={c.tracked ? undefined : "text-ink-3"}>
                                {i > 0 && ", "}
                                {c.name}
                              </span>
                            ))}
                            {r.rivals.length > 3 && <span className="text-ink-3"> +{r.rivals.length - 3}</span>}
                          </span>
                          {r.firstRival && <span className="block text-[12px] text-ink-3 truncate">{r.firstRival} is named first</span>}
                        </>
                      ) : (
                        "None"
                      )}
                    </td>
                    <td className="num tnum">
                      {r.status === "succeeded_no_citations" ? (
                        <span className="text-[12px] text-ink-3">No citation data</span>
                      ) : r.status === "failed" ? (
                        "–"
                      ) : (
                        <>
                          {r.citations}
                          {r.ownCited && <span className="text-mark-ink text-[12px]">, yours</span>}
                        </>
                      )}
                    </td>
                    <td className="text-[12px] text-ink-3 whitespace-nowrap tnum">{fmtDate(r.observedAt, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No answers match" body="Try a longer period or clear the filters." />
        )}
        {pages > 1 && (
          <div className="flex items-center justify-between px-4 h-11 border-t border-line text-[12px]">
            <span className="text-ink-3 tnum">
              Page {page} of {pages}
            </span>
            <span className="flex gap-3">
              {page > 1 && (
                <Link href={qs({ page: String(page - 1) })} className="text-ink-2 hover:text-ink">
                  Previous
                </Link>
              )}
              {page < pages && (
                <Link href={qs({ page: String(page + 1) })} className="text-ink-2 hover:text-ink">
                  Next
                </Link>
              )}
            </span>
          </div>
        )}
      </Panel>
    </>
  );
}
