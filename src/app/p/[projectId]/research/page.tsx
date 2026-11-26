import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { researchState, AGENTS } from "@/lib/research";
import { Empty, PageHeader, Panel, Status, fmtDate, fmtPct, fmtAgo } from "@/components/ui";
import { AutoRefresh, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { researchAgainAction } from "../actions";

export const metadata = { title: "Research" };

const KIND_OF: Record<string, string> = { new_pages: "new_page", page_edits: "page_edit", technical: "technical", outreach: "outreach", community: "community" };
const READS: Record<string, string> = {
  new_pages: "Questions where rivals are named and you are not, comparison questions, and the best-of lists answers cite.",
  page_edits: "Your pages that answers cite, the rival pages cited instead, and claims that disagree with your facts.",
  technical: "robots.txt for AI crawlers, sitemap, structured data, llms.txt, rendering without JavaScript and response time.",
  outreach: "Review sites, listicles and roundups that answers cite without naming you.",
  community: "Reddit threads, forums and Q&A pages that answers quote, and whether each is still open.",
};

export default async function Research({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { project } = await requireProject(projectId);
  const db = await getDb();
  const [rs, runs] = await Promise.all([researchState(projectId), db.select().from(s.researchRuns).where(eq(s.researchRuns.projectId, projectId)).orderBy(desc(s.researchRuns.createdAt)).limit(10)]);
  const report = rs.lastSucceeded?.report;
  const running = !!rs.running;
  const agents = report?.agents ?? [];

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={running} />
      <PageHeader
        title="Research"
        sub={`Five agents read the answers, open the pages AI cites, audit ${project.domain} and check the threads AI quotes. Their findings are ranked into one plan.${project.focus ? ` Focus: ${project.focus}.` : ""}`}
        actions={
          <form action={researchAgainAction.bind(null, projectId)}>
            <SubmitButton variant="primary" disabled={!rs.canRun} title={!rs.hasScan ? "Needs one finished scan" : undefined} pendingText="Starting">
              {running ? "Research running" : rs.cost ? `Research again, ${rs.cost} credits` : "Run research"}
            </SubmitButton>
          </form>
        }
      />

      {running && (
        <div className="mb-4">
          <Panel>
            <p className="text-[13px]">
              <Status tone="amber">{rs.running!.stage ?? "Running"}</Status> <span className="text-ink-3">started {fmtAgo(rs.running!.startedAt)}; about ten minutes.</span>
            </p>
          </Panel>
        </div>
      )}

      {!report ? (
        <Panel>
          <Empty title="No research yet" body={rs.hasScan ? "Run research to turn the stored answers into a ranked plan. The first run is free." : "Research starts after the first scan finishes."} />
        </Panel>
      ) : (
        <>
          <p className="text-[12px] text-ink-3 mb-4">
            Last run {fmtDate(rs.lastSucceeded!.finishedAt, true)}: read <span className="font-mono tnum">{report.answersRead}</span> answers and proposed <span className="font-mono tnum">{report.actionsProposed}</span> actions.
          </p>
          <div className="grid md:grid-cols-2 xl:grid-cols-5 gap-4">
            {AGENTS.map((ag) => {
              const a = agents.find((x) => x.id === ag.id);
              return (
                <section key={ag.id} className="bg-card border border-line rounded-[12px] p-4 grid gap-3 content-start">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="text-[13px] font-medium">{ag.label}</h2>
                    <Link href={`/p/${projectId}/plan?kind=${KIND_OF[ag.id]}`} className="text-[12px] text-ink-2 hover:text-ink whitespace-nowrap">
                      <span className="font-mono tnum">{a?.findings ?? 0}</span> on the plan
                    </Link>
                  </div>
                  <p className="text-[12px] text-ink-3 leading-[17px]">{READS[ag.id]}</p>
                  {a && Object.keys(a.categories).length > 0 && (
                    <ul className="grid gap-1 text-[12px]">
                      {Object.entries(a.categories)
                        .sort((x, y) => y[1] - x[1])
                        .map(([k, n]) => (
                          <li key={k} className="flex justify-between gap-2">
                            <span className="text-ink-2 truncate">{k}</span>
                            <span className="font-mono tnum text-ink-3">{n}</span>
                          </li>
                        ))}
                    </ul>
                  )}
                  {a?.notes.map((n) => (
                    <p key={n} className="text-[12px] text-ink-2">
                      {n}
                    </p>
                  ))}
                </section>
              );
            })}
          </div>

          <div className="mt-4 grid xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 items-start">
            <Panel title="Technical audit" meta={`${project.domain}, read as CitewiseBot`} pad={false}>
              <table className="data-table">
                <tbody>
                  {report.technical.map((c) => (
                    <tr key={c.id}>
                      <td className="w-[90px]">
                        <Status tone={c.status === "fine" ? "green" : c.status === "fix" ? "red" : "gray"}>{c.status === "fine" ? "Fine" : c.status === "fix" ? "Fix" : "Unknown"}</Status>
                      </td>
                      <td>
                        <p className="text-[13px]">{c.label}</p>
                        <p className="text-[12px] text-ink-3">{c.detail}</p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
            <Panel title="Topics" meta="Last 30 days, unbranded questions" pad={false}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Topic</th>
                    <th className="num">You</th>
                    <th>Leader</th>
                    <th className="num">Answers</th>
                  </tr>
                </thead>
                <tbody>
                  {report.topics.map((t) => (
                    <tr key={t.topic}>
                      <td>{t.topic}</td>
                      <td className="num">{fmtPct(t.brandRate * 100)}</td>
                      <td>
                        {t.leader ?? "none"} <span className="text-ink-3 tnum">{t.leader ? fmtPct(t.leaderRate * 100) : ""}</span>
                      </td>
                      <td className="num">{t.answers}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="px-4 py-3 border-t border-line grid gap-1 text-[12px] text-ink-3">
                {report.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </Panel>
          </div>
        </>
      )}

      <div className="mt-4">
        <Panel title="Runs" pad={false}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Started</th>
                <th>Trigger</th>
                <th>Status</th>
                <th className="num">Credits</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className="tnum">{fmtDate(r.startedAt ?? r.createdAt, true)}</td>
                  <td>{r.trigger === "first_scan" ? "After the first scan" : r.trigger === "api" ? "API" : "By hand"}</td>
                  <td>
                    <Status tone={r.status === "succeeded" ? "green" : r.status === "failed" ? "red" : "amber"}>{r.status === "succeeded" ? "Done" : r.status === "failed" ? "Failed" : (r.stage ?? "Running")}</Status>
                  </td>
                  <td className="num">{r.status === "succeeded" ? r.creditsHeld : 0}</td>
                  <td className="text-[12px] text-ink-3">{r.error ?? (r.report ? `${r.report.actionsProposed} actions from ${r.report.answersRead} answers` : "")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
    </>
  );
}
