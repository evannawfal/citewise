import Link from "next/link";
import { desc, eq, inArray } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import type { WorkflowSchedule } from "@/db/schema";
import { RECIPES, STEPS } from "@/lib/workflows";
import { llmAvailable } from "@/lib/llm";
import { Empty, PageHeader, Panel, Status, fmtDate } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Composer } from "@/components/widgets";
import { Flash } from "@/components/flash";
import { workflowDesign, workflowFromRecipe } from "../actions-workflows";

export const metadata = { title: "Workflows" };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const scheduleLabel = (sch: WorkflowSchedule, tz?: string) =>
  sch.kind === "manual" ? "By hand" : sch.kind === "once" ? `Once, ${sch.at}` : sch.kind === "daily" ? `Daily at ${sch.time}${tz ? ` ${tz}` : ""}` : `${DAYS[sch.weekday]}s at ${sch.time}${tz ? ` ${tz}` : ""}`;
const APPROVAL: Record<string, string> = { every_run: "Approve every run", first_run: "Approve the first run", never: "No approval", notify: "Notify only" };
const RUN_TONE: Record<string, "green" | "red" | "amber" | "gray"> = { succeeded: "green", failed: "red", running: "amber", waiting: "amber", queued: "amber", waiting_approval: "amber", cancelled: "gray" };
const RUN_LABEL: Record<string, string> = { succeeded: "Succeeded", failed: "Failed", running: "Running", waiting: "Waiting on work", queued: "Queued", waiting_approval: "Needs approval", cancelled: "Cancelled" };

export default async function Workflows({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  await requireProject(projectId);
  const db = await getDb();
  const wfs = await db.select().from(s.workflows).where(eq(s.workflows.projectId, projectId)).orderBy(desc(s.workflows.createdAt));
  const runs = wfs.length ? await db.select().from(s.workflowRuns).where(inArray(s.workflowRuns.workflowId, wfs.map((w) => w.id))).orderBy(desc(s.workflowRuns.createdAt)).limit(200) : [];
  const questions: string[] = sp.questions ? JSON.parse(sp.questions) : [];

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Workflows" sub="Chains of steps that run on a schedule: scan, measure, research, draft, check social, send a digest. Each step's result is saved, so a failed run resumes where it stopped. Runs can wait for your approval." />

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
        <Panel title="Your workflows" pad={false}>
          {wfs.length ? (
            <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Workflow</th>
                  <th>Schedule</th>
                  <th>Approval</th>
                  <th>Last run</th>
                  <th>Next</th>
                </tr>
              </thead>
              <tbody>
                {wfs.map((w) => {
                  const last = runs.find((r) => r.workflowId === w.id);
                  return (
                    <tr key={w.id}>
                      <td>
                        <Link href={`/p/${projectId}/workflows/${w.id}`} className="hover:underline underline-offset-4 font-medium">
                          {w.name}
                        </Link>
                        <p className="text-[12px] text-ink-3">
                          {w.steps.length} steps{w.status === "paused" ? ", paused" : ""}
                        </p>
                      </td>
                      <td className="text-[13px]">{scheduleLabel(w.schedule)}</td>
                      <td className="text-[13px] text-ink-2">{APPROVAL[w.approvalMode]}</td>
                      <td>{last ? <Status tone={RUN_TONE[last.status]}>{RUN_LABEL[last.status]}</Status> : <span className="text-[12px] text-ink-3">Never run</span>}</td>
                      <td className="text-[12px] text-ink-3 tnum">{w.status === "active" && w.nextRunAt ? fmtDate(w.nextRunAt, true) : "none"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          ) : (
            <Empty title="No workflows yet" body="Start from a recipe on the right, or describe what you want and Vayl builds it." />
          )}
        </Panel>

        <div className="grid gap-4">
          <Panel title="Describe a workflow">
            <form action={workflowDesign.bind(null, projectId)} className="grid gap-2">
              <input type="hidden" name="tz" value="" />
              <Composer name="request" rows={3} defaultValue={sp.request} disabled={!llmAvailable()} placeholder="Every Monday, check how we did against Fernbill, draft one page and email me a summary" />
              {questions.length > 0 && (
                <div className="grid gap-1.5">
                  <p className="text-[12px] text-ink-2">A few questions before building it:</p>
                  <ul className="grid gap-1 text-[13px] list-disc pl-5">
                    {questions.map((q) => (
                      <li key={q}>{q}</li>
                    ))}
                  </ul>
                  <textarea name="answers" rows={3} required className="w-full rounded-[3px] border border-line-strong bg-card px-2.5 py-2 text-[13px]" placeholder="Your answers" />
                </div>
              )}
              <div className="flex justify-end">
                <SubmitButton variant="primary" disabled={!llmAvailable()} pendingText="Designing">
                  {questions.length ? "Build it" : "Design"}
                </SubmitButton>
              </div>
            </form>
          </Panel>

          <Panel title="Recipes" meta="Tested step chains" pad={false}>
            <ul className="divide-y divide-line">
              {RECIPES.map((r) => (
                <li key={r.id} className="px-4 py-3 grid gap-1.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-[13px] font-medium">{r.name}</p>
                    <form action={workflowFromRecipe.bind(null, projectId, r.id)}>
                      <SubmitButton size="sm">Use</SubmitButton>
                    </form>
                  </div>
                  <p className="text-[12px] text-ink-2">{r.description}</p>
                  <p className="text-[11px] text-ink-3 font-mono">{r.steps().map((x) => STEPS[x.type].label).join(" > ")}</p>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}
