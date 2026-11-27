"use server";

import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { WorkflowSchedule, WorkflowStep } from "@/db/schema";
import { id } from "@/lib/ids";
import { projectPath, str, guard } from "@/lib/action-helpers";

// --- Workflows -------------------------------------------------------------------
export async function workflowFromRecipe(pid: string, recipeId: string) {
  return guard(pid, (wid: string) => `/workflows/${wid}`, async () => {
    const wf = await import("@/lib/workflows");
    const r = wf.RECIPES.find((x) => x.id === recipeId);
    if (!r) throw new Error("Unknown recipe.");
    return wf.createWorkflow(pid, { name: r.name, description: r.description, recipe: r.id, steps: r.steps(), schedule: r.schedule, approvalMode: r.approvalMode, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  }, "Workflow created. It is active on its schedule; run it now to try it.");
}

export async function workflowDesign(pid: string, fd: FormData) {
  const request = str(fd, "request");
  const answers = str(fd, "answers");
  return guard(
    pid,
    (r: { questions: string[]; wid?: string }) => (r.wid ? `/workflows/${r.wid}` : `/workflows?request=${encodeURIComponent(request)}&questions=${encodeURIComponent(JSON.stringify(r.questions))}`),
    async () => {
      const wf = await import("@/lib/workflows");
      const d = await wf.designWorkflow(pid, request, answers || undefined);
      if (d.questions.length) return { questions: d.questions };
      const wid = await wf.createWorkflow(pid, { ...d.workflow, recipe: null, timezone: str(fd, "tz") || "UTC" });
      return { questions: [], wid };
    },
  );
}

async function ownWorkflow(pid: string, wid: string) {
  const db = await getDb();
  const [w] = await db.select().from(s.workflows).where(and(eq(s.workflows.id, wid), eq(s.workflows.projectId, pid)));
  if (!w) throw new Error("No such workflow.");
  return w;
}

export async function workflowRun(pid: string, wid: string, replace: boolean) {
  return guard(pid, `/workflows/${wid}`, async () => {
    await ownWorkflow(pid, wid);
    try {
      return await (await import("@/lib/workflows")).startRun(wid, "manual", { replace });
    } catch (e) {
      if ((e as Error).constructor.name === "WorkflowConflictError" || /already has a run/.test((e as Error).message)) redirect(projectPath(pid, `/workflows/${wid}?conflict=1`));
      throw e;
    }
  }, "Run started.");
}

export async function workflowSaveSteps(pid: string, wid: string, fd: FormData) {
  return guard(pid, `/workflows/${wid}`, async () => {
    const w = await ownWorkflow(pid, wid);
    const raw = str(fd, "steps");
    const steps = JSON.parse(raw) as WorkflowStep[];
    for (const st of steps) if (!st.id) st.id = id("stp");
    const kind = str(fd, "scheduleKind");
    const schedule: WorkflowSchedule = kind === "daily" ? { kind, time: str(fd, "time") || "09:00" } : kind === "weekly" ? { kind, time: str(fd, "time") || "09:00", weekday: Number(str(fd, "weekday")) } : { kind: "manual" };
    await (await import("@/lib/workflows")).updateWorkflow(w.id, { name: str(fd, "name") || w.name, steps, schedule, timezone: str(fd, "timezone") || w.timezone, approvalMode: (str(fd, "approvalMode") || w.approvalMode) as "never" });
  }, "Workflow saved.");
}

export async function workflowToggle(pid: string, wid: string) {
  return guard(pid, `/workflows/${wid}`, async () => {
    const w = await ownWorkflow(pid, wid);
    await (await import("@/lib/workflows")).updateWorkflow(w.id, { status: w.status === "active" ? "paused" : "active" });
  });
}

export async function workflowDelete(pid: string, wid: string) {
  return guard(pid, "/workflows", async () => {
    await ownWorkflow(pid, wid);
    const db = await getDb();
    await db.delete(s.workflows).where(eq(s.workflows.id, wid));
  }, "Workflow deleted.");
}

export async function runControl(pid: string, wid: string, runId: string, op: "approve" | "cancel" | "resume") {
  return guard(pid, `/workflows/${wid}`, async ({ session }) => {
    await ownWorkflow(pid, wid);
    const wf = await import("@/lib/workflows");
    if (op === "approve") await wf.approveRun(runId, session.userId);
    if (op === "cancel") await wf.cancelRun(runId);
    if (op === "resume") await wf.resumeRun(runId);
  });
}
