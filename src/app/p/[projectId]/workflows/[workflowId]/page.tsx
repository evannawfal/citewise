import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { STEPS, progression, stepLabel } from "@/lib/workflows";
import { Notice, PageHeader, Panel, Status, fmtDate, inputClass, selectClass } from "@/components/ui";
import { AutoRefresh, SubmitButton } from "@/components/client";
import { SmallChart } from "@/components/widgets";
import { WorkflowEditor, type PaletteItem } from "@/components/workflow-editor";
import { Flash } from "@/components/flash";
import { runControl, workflowDelete, workflowRun, workflowSaveSteps, workflowToggle } from "../../actions-workflows";

export const metadata = { title: "Workflow" };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const STEP_TONE: Record<string, "green" | "red" | "amber" | "gray"> = { succeeded: "green", failed: "red", running: "amber", waiting: "amber", pending: "gray", skipped: "gray" };
const RUN_LABEL: Record<string, string> = { succeeded: "Succeeded", failed: "Failed", running: "Running", waiting: "Waiting on work", queued: "Queued", waiting_approval: "Needs approval", cancelled: "Cancelled" };

type ZDef = { def: { type: string; innerType?: ZDef } };
const fieldKind = (t: ZDef): "number" | "text" => {
  const inner = t.def.type === "optional" && t.def.innerType ? t.def.innerType : t;
  return inner.def.type === "number" ? "number" : "text";
};

export default async function Workflow({ params, searchParams }: { params: Promise<{ projectId: string; workflowId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId, workflowId } = await params;
  const sp = await searchParams;
  await requireProject(projectId);
  const db = await getDb();
  const [wf] = await db.select().from(s.workflows).where(and(eq(s.workflows.id, workflowId), eq(s.workflows.projectId, projectId)));
  if (!wf) notFound();
  const [runs, prog] = await Promise.all([db.select().from(s.workflowRuns).where(eq(s.workflowRuns.workflowId, wf.id)).orderBy(desc(s.workflowRuns.createdAt)).limit(15), progression(wf.id)]);
  const palette: PaletteItem[] = Object.entries(STEPS).map(([type, d]) => ({ type, label: d.label, description: d.description, fields: Object.entries(d.config.shape).map(([key, t]) => ({ key, kind: fieldKind(t as unknown as ZDef) })) }));
  const active = runs.some((r) => ["queued", "running", "waiting"].includes(r.status));
  const sch = wf.schedule;

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={active} everyMs={5000} />
      <PageHeader
        title={wf.name}
        sub={wf.description ?? `${wf.steps.length} steps.`}
        actions={
          <>
            <form action={workflowToggle.bind(null, projectId, wf.id)}>
              <SubmitButton>{wf.status === "active" ? "Pause schedule" : "Resume schedule"}</SubmitButton>
            </form>
            <form action={workflowRun.bind(null, projectId, wf.id, false)}>
              <SubmitButton variant="primary" pendingText="Starting">
                Run now
              </SubmitButton>
            </form>
          </>
        }
      />
      {sp.conflict && (
        <div className="mb-4">
          <Notice tone="warn">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>This workflow already has a run in progress. Starting another would do the same work twice.</span>
              <form action={workflowRun.bind(null, projectId, wf.id, true)}>
                <SubmitButton size="sm" variant="danger">
                  Cancel it and start over
                </SubmitButton>
              </form>
            </div>
          </Notice>
        </div>
      )}

      <form action={workflowSaveSteps.bind(null, projectId, wf.id)} className="grid gap-4">
        <Panel title="Steps" meta="Top to bottom is run order">
          <WorkflowEditor initial={wf.steps} palette={palette} />
        </Panel>
        <Panel title="Schedule and approval">
          <div className="grid sm:grid-cols-2 xl:grid-cols-6 gap-3 items-end">
            <label className="grid gap-1 text-[12px] text-ink-2 xl:col-span-2">
              Name
              <input name="name" defaultValue={wf.name} className={inputClass} />
            </label>
            <label className="grid gap-1 text-[12px] text-ink-2">
              Runs
              <select name="scheduleKind" defaultValue={sch.kind === "once" ? "manual" : sch.kind} className={selectClass}>
                <option value="manual">By hand</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </label>
            <label className="grid gap-1 text-[12px] text-ink-2">
              Day (weekly)
              <select name="weekday" defaultValue={sch.kind === "weekly" ? String(sch.weekday) : "1"} className={selectClass}>
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-[12px] text-ink-2">
              Time
              <input name="time" type="time" defaultValue={sch.kind === "daily" || sch.kind === "weekly" ? sch.time : "09:00"} className={inputClass} />
            </label>
            <label className="grid gap-1 text-[12px] text-ink-2">
              Timezone
              <input name="timezone" defaultValue={wf.timezone} className={inputClass} />
            </label>
            <label className="grid gap-1 text-[12px] text-ink-2 xl:col-span-2">
              Approval
              <select name="approvalMode" defaultValue={wf.approvalMode} className={selectClass}>
                <option value="every_run">Wait for approval on every run</option>
                <option value="first_run">Wait for approval on the first run only</option>
                <option value="notify">Run, and notify when it starts</option>
                <option value="never">Run without asking</option>
              </select>
            </label>
            <p className="text-[12px] text-ink-3 xl:col-span-3">
              {wf.status === "active" && wf.nextRunAt ? `Next run ${fmtDate(wf.nextRunAt, true)}.` : "No scheduled run."} {wf.runCount} run{wf.runCount === 1 ? "" : "s"} so far.
            </p>
            <div className="flex justify-end">
              <SubmitButton pendingText="Saving">Save workflow</SubmitButton>
            </div>
          </div>
        </Panel>
      </form>

      <div className="mt-4 grid xl:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
        <Panel title="Runs" pad={false}>
          {runs.length ? (
            <ol className="divide-y divide-line">
              {runs.map((r) => (
                <li key={r.id} className="px-4 py-3 grid gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px]">
                      <Status tone={r.status === "succeeded" ? "green" : r.status === "failed" ? "red" : r.status === "cancelled" ? "gray" : "amber"}>{RUN_LABEL[r.status]}</Status>{" "}
                      <span className="text-ink-3 text-[12px] tnum">{fmtDate(r.createdAt, true)}, {r.trigger === "schedule" ? "scheduled" : r.trigger}</span>
                    </span>
                    <span className="flex gap-1">
                      {r.status === "waiting_approval" && (
                        <form action={runControl.bind(null, projectId, wf.id, r.id, "approve")}>
                          <SubmitButton size="sm" variant="primary">
                            Approve
                          </SubmitButton>
                        </form>
                      )}
                      {r.status === "failed" && (
                        <form action={runControl.bind(null, projectId, wf.id, r.id, "resume")}>
                          <SubmitButton size="sm">Resume from the failed step</SubmitButton>
                        </form>
                      )}
                      {["queued", "running", "waiting", "waiting_approval"].includes(r.status) && (
                        <form action={runControl.bind(null, projectId, wf.id, r.id, "cancel")}>
                          <SubmitButton size="sm" variant="ghost">
                            Cancel
                          </SubmitButton>
                        </form>
                      )}
                    </span>
                  </div>
                  <ol className="grid gap-1">
                    {r.results.map((res, i) => {
                      const st = wf.steps.find((x) => x.id === res.stepId);
                      return (
                        <li key={res.stepId} className="grid grid-cols-[18px_150px_minmax(0,1fr)] gap-2 text-[12px] items-baseline">
                          <span className="font-mono text-ink-3 tnum">{i + 1}</span>
                          <Status tone={STEP_TONE[res.status]}>{stepLabel(st)}</Status>
                          <span className={res.status === "failed" ? "text-neg" : "text-ink-2"}>
                            {res.error && res.status !== "succeeded" ? `${res.error}${res.attempts ? ` (attempt ${res.attempts})` : ""}` : (res.summary ?? "")}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                </li>
              ))}
            </ol>
          ) : (
            <p className="px-4 py-6 text-[13px] text-ink-2">No runs yet. Run it now to try it.</p>
          )}
        </Panel>
        <div className="grid gap-4">
          {prog.length > 0 && (
            <Panel title="Progress" meta="Visibility at each run, from Measure steps">
              {prog.length > 1 ? (
                <SmallChart chartType="line" data={prog.map((p) => ({ run: p.at, visibility: p.visibility ?? 0 }))} xKey="run" series={["visibility"]} height={180} />
              ) : (
                <p className="text-[13px] text-ink-2">
                  Baseline: {prog[0].visibility?.toFixed(1) ?? "n/a"}% ({prog[0].num}/{prog[0].den}). The line appears after the next run.
                </p>
              )}
            </Panel>
          )}
          <Panel title="Delete">
            <form action={workflowDelete.bind(null, projectId, wf.id)} className="flex items-center justify-between gap-3">
              <p className="text-[13px] text-ink-2">Runs and their results are deleted too.</p>
              <SubmitButton variant="danger" confirm={`Delete ${wf.name}?`}>
                Delete workflow
              </SubmitButton>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
