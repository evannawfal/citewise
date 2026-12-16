import Link from "next/link";
import { and, eq, sql } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { latestRuns, activePlatforms, repsFor } from "@/lib/scans";
import { platformInfo, REAL_PLATFORMS, platformConfigured } from "@/lib/platforms";
import { promptCap } from "@/lib/services/prompts";
import { Empty, PageHeader, Panel, Status, fmtDate } from "@/components/ui";
import { AutoRefresh } from "@/components/client";
import { Flash } from "@/components/flash";

export const metadata = { title: "Scans" };

const TONE = { queued: "gray", running: "amber", complete: "green", partial: "amber", failed: "red" } as const;

export default async function Runs({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { project } = await requireProject(projectId);
  const db = await getDb();
  const runs = await latestRuns(projectId, 30);
  const ids = runs.map((r) => r.id);
  const counts = ids.length
    ? await db
        .select({ runId: s.answers.runId, status: s.answers.status, n: sql<number>`count(*)::int`, cost: sql<number>`coalesce(sum(${s.answers.costUsd}),0)` })
        .from(s.answers)
        .where(sql`${s.answers.runId} in ${ids}`)
        .groupBy(s.answers.runId, s.answers.status)
    : [];
  const firstErrors = ids.length
    ? await db
        .select({ runId: s.answers.runId, error: s.answers.error })
        .from(s.answers)
        .where(and(sql`${s.answers.runId} in ${ids}`, eq(s.answers.status, "failed")))
        .limit(200)
    : [];
  const cap = await promptCap(projectId);
  const platforms = activePlatforms(project);
  const missing = project.isDemo ? [] : project.platforms.filter((p) => !platformConfigured(p));
  const running = runs.some((r) => r.status === "queued" || r.status === "running");
  const active = await (await getDb()).select({ intent: s.prompts.intent }).from(s.prompts).where(and(eq(s.prompts.projectId, projectId), eq(s.prompts.status, "active")));
  const perScan = active.reduce((n, p) => n + repsFor(p.intent, project.repetitions), 0) * platforms.length;

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={running} />
      <PageHeader
        title="Scans"
        sub={`Each scan freezes the prompt wording, engines, model and settings, so scans with the same setup can be compared. ${cap.occupied} prompts × ${platforms.length} engines${project.repetitions > 1 ? `, with ${project.repetitions} repetitions for purchase, comparison and alternatives prompts,` : ""} = ${perScan} answers per scan.`}
      />
      {missing.length > 0 && (
        <Panel className="mb-4">
          <p className="text-[13px]">
            <span className="font-medium">Not collecting from {missing.map((p) => platformInfo(p).label).join(", ")}.</span>{" "}
            <span className="text-ink-2">
              Each needs its own credentials on the server: {missing.map((p) => `${platformInfo(p).short} needs ${REAL_PLATFORMS.find((x) => x.id === p)?.requires}`).join("; ")}. See{" "}
              <Link href={`/p/${projectId}/integrations`} className="underline underline-offset-2">
                Integrations
              </Link>
              .
            </span>
          </p>
        </Panel>
      )}
      <Panel pad={false}>
        {runs.length ? (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Started (UTC)</th>
                  <th>Status</th>
                  <th>Trigger</th>
                  <th>Engines and models</th>
                  <th className="num">Answers</th>
                  <th className="num">Failed</th>
                  <th className="num">No citations</th>
                  <th className="num">Cost</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => {
                  const by = Object.fromEntries(counts.filter((c) => c.runId === r.id).map((c) => [c.status, Number(c.n)]));
                  const cost = counts.filter((c) => c.runId === r.id).reduce((t, c) => t + Number(c.cost), 0);
                  const done = (by.succeeded ?? 0) + (by.succeeded_no_citations ?? 0) + (by.failed ?? 0);
                  const err = firstErrors.find((e) => e.runId === r.id)?.error;
                  return (
                    <tr key={r.id}>
                      <td className="tnum text-[13px] whitespace-nowrap">
                        <Link href={`/p/${projectId}/answers?run=${r.id}&status=all`} className="hover:underline underline-offset-4">
                          {fmtDate(r.startedAt ?? r.createdAt, true)}
                        </Link>
                      </td>
                      <td>
                        <Status tone={TONE[r.status]}>
                          {r.status === "partial" ? `Partial: ${by.failed ?? 0} of ${r.expectedTotal} calls failed` : r.status === "running" ? `Running, ${done}/${r.expectedTotal}` : r.status[0].toUpperCase() + r.status.slice(1)}
                        </Status>
                        {err && <div className="text-[11px] text-ink-3 mt-0.5 max-w-[280px] truncate" title={err}>{err}</div>}
                      </td>
                      <td className="text-[13px] text-ink-2">{r.trigger}</td>
                      <td className="text-[12px] text-ink-2">
                        {r.platforms.map((p) => (
                          <div key={p}>
                            {platformInfo(p).short} <span className="font-mono text-ink-3">{r.settings.models[p]}</span>
                          </div>
                        ))}
                      </td>
                      <td className="num tnum">
                        {(by.succeeded ?? 0) + (by.succeeded_no_citations ?? 0)}
                        <span className="text-ink-3">/{r.expectedTotal}</span>
                      </td>
                      <td className="num tnum">{by.failed ? <Link href={`/p/${projectId}/answers?run=${r.id}&status=failed`} className="text-neg hover:underline">{by.failed}</Link> : 0}</td>
                      <td className="num tnum">{by.succeeded_no_citations ?? 0}</td>
                      <td className="num tnum text-[13px]">{project.isDemo ? "–" : `US$${cost.toFixed(2)}`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No scans yet" body="Run a scan from the header. It asks every active prompt on each connected engine." />
        )}
      </Panel>
      <p className="mt-3 text-[12px] text-ink-3">
        Calls run at most {process.env.COLLECT_CONCURRENCY ?? 4} at a time and are retried three times (2 s, 8 s, 30 s) before being recorded as failed. When a vendor refuses the account (a bad key or no balance), the scan stops asking it. One scan runs at a time per project.
      </p>
    </>
  );
}
