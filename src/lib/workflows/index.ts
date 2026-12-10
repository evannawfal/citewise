import { and, desc, eq, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import type { StepResult, WorkflowSchedule, WorkflowStep } from "@/db/schema";
import { id } from "@/lib/ids";
import { enqueue } from "@/lib/jobs/queue";
import { notify } from "@/lib/notify";
import { llmJson } from "@/lib/llm";
import { overview } from "@/lib/metrics";
import { localParts, hhmm } from "@/lib/time";
import { measureSummary } from "./summary";

// Workflows are a chain of steps from a fixed palette. A run moves one step
// at a time through the job queue and saves the result of every step, so a
// failure or a restart resumes from the last step that succeeded. Steps that
// wait on other work (a scan, research, the agent) poll instead of blocking.

export class WorkflowConflictError extends Error {
  constructor(public runId: string) {
    super("This workflow already has a run in progress. Cancel it first or wait for it to finish.");
  }
}

type Ctx = { projectId: string; workspaceId: string; run: typeof s.workflowRuns.$inferSelect; state: Record<string, unknown> };
type Outcome = { done: true; summary: string; output?: Record<string, unknown> } | { done: false; waitMs: number; state?: Record<string, unknown>; summary?: string };

type StepDef = { label: string; description: string; config: z.ZodObject<z.ZodRawShape>; run: (c: Ctx, config: Record<string, unknown>) => Promise<Outcome> };

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

export const STEPS: Record<string, StepDef> = {
  run_scan: {
    label: "Run a scan",
    description: "Ask every tracked prompt on every connected engine and wait for the answers. Skipped if a scan finished in the last 20 hours.",
    config: z.object({ skipIfRecentHours: z.number().optional() }),
    run: async (c, cfg) => {
      const db = await getDb();
      const { createRun } = await import("@/lib/scans");
      if (c.state.scanRunId) {
        const [r] = await db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.id, String(c.state.scanRunId)));
        if (r && (r.status === "queued" || r.status === "running")) return { done: false, waitMs: 60_000, summary: "Waiting for the scan" };
        return { done: true, summary: `Scan ${r?.status ?? "finished"}`, output: { scanRunId: r?.id, status: r?.status } };
      }
      const [recent] = await db.select().from(s.visibilityRuns).where(and(eq(s.visibilityRuns.projectId, c.projectId), inArray(s.visibilityRuns.status, ["complete", "partial"]))).orderBy(desc(s.visibilityRuns.finishedAt)).limit(1);
      const hours = num(cfg.skipIfRecentHours, 20);
      if (recent?.finishedAt && Date.now() - recent.finishedAt.getTime() < hours * 3_600_000) return { done: true, summary: "Used the scan from " + recent.finishedAt.toISOString().slice(0, 16).replace("T", " ") + " UTC", output: { scanRunId: recent.id } };
      const r = await createRun(c.projectId, "schedule");
      return { done: false, waitMs: 60_000, state: { scanRunId: r.runId }, summary: `Scan started: ${r.expectedTotal} answers` };
    },
  },
  measure: {
    label: "Measure visibility",
    description: "Record visibility, citation share and position, and compare with the first run of this workflow (the baseline) and the previous run.",
    config: z.object({ rangeDays: z.number().optional() }),
    run: async (c, cfg) => {
      const rangeDays = num(cfg.rangeDays, 7);
      const ov = await overview(c.projectId, { rangeDays });
      const now = { visibility: ov.brand.visibility.pct, visibilityNum: ov.brand.visibility.num, visibilityDen: ov.brand.visibility.den, citationShare: ov.brand.citationShare.pct, averagePosition: ov.brand.averagePosition, leader: ov.leaderboard[0]?.name ?? null, at: new Date().toISOString() };
      const db = await getDb();
      const [wf] = await db.select().from(s.workflows).where(eq(s.workflows.id, c.run.workflowId));
      const prior = await db.select().from(s.workflowRuns).where(and(eq(s.workflowRuns.workflowId, wf.id), eq(s.workflowRuns.status, "succeeded"))).orderBy(desc(s.workflowRuns.createdAt)).limit(50);
      const metricsOf = (r: (typeof prior)[number]) => r.results.find((x) => x.stepId && (x.output as { visibility?: number } | undefined)?.visibility !== undefined)?.output as typeof now | undefined;
      const previous = prior.length ? metricsOf(prior[0]) : undefined;
      const baseline = prior.length ? metricsOf(prior[prior.length - 1]) : undefined;
      const d = (a?: number | null, b?: number | null) => (a == null || b == null ? null : Math.round((a - b) * 10) / 10);
      const lead = ov.leaderboard[0];
      const out = { ...now, deltaVsPrevious: d(now.visibility, previous?.visibility), deltaVsBaseline: d(now.visibility, baseline?.visibility), baselineAt: baseline?.at ?? now.at, deltaVsPreviousPeriod: ov.brand.visibilityDelta, rank: ov.brand.rank, companiesNamed: ov.brand.companiesNamed, inScope: ov.window.inScope };
      const summary = measureSummary({ rangeDays, inScope: ov.window.inScope, hasPrior: ov.window.hasPrior, visibility: ov.brand.visibility, visibilityDelta: ov.brand.visibilityDelta, deltaVsBaseline: out.deltaVsBaseline, rank: ov.brand.rank, companiesNamed: ov.brand.companiesNamed, leader: lead ? { name: lead.name, pct: lead.visibility.pct, isBrand: lead.isBrand } : null });
      return { done: true, summary, output: out };
    },
  },
  research: {
    label: "Research",
    description: "Rerun research to refresh the plan. Skipped if it ran in the last 7 days. Later runs cost 500 credits.",
    config: z.object({ minDaysBetween: z.number().optional() }),
    run: async (c, cfg) => {
      const { researchState, startResearch } = await import("@/lib/research");
      if (c.state.researchRunId) {
        const st = await researchState(c.projectId);
        if (st.running) return { done: false, waitMs: 60_000, summary: `Research: ${st.running.stage ?? "running"}` };
        return { done: true, summary: st.last?.status === "succeeded" ? `Plan refreshed: ${st.last.report?.actionsProposed ?? 0} actions` : `Research ${st.last?.status}`, output: { researchRunId: c.state.researchRunId } };
      }
      const st = await researchState(c.projectId);
      if (st.lastSucceeded?.finishedAt && Date.now() - st.lastSucceeded.finishedAt.getTime() < num(cfg.minDaysBetween, 7) * 86_400_000) return { done: true, summary: "Research is recent; skipped" };
      const rid = await startResearch(c.projectId, "manual");
      return { done: false, waitMs: 60_000, state: { researchRunId: rid } };
    },
  },
  draft_top_pages: {
    label: "Draft top new pages",
    description: "Have Citewise write the highest-ranked new pages on the plan (about 65 credits each). Drafts wait for review.",
    config: z.object({ count: z.number().optional() }),
    run: async (c, cfg) => {
      const { planBatch } = await import("@/lib/content/opportunities");
      const r = await planBatch(c.projectId, num(cfg.count, 2), "workflow");
      return { done: true, summary: r.started.length ? `Drafting ${r.started.length} page${r.started.length === 1 ? "" : "s"}` : r.reason ?? "Nothing to draft", output: r };
    },
  },
  prepare_fixes: {
    label: "Prepare page fixes",
    description: "Prepare code changes for the top page edits and technical fixes. Pull requests are opened only when someone reviews them.",
    config: z.object({ count: z.number().optional() }),
    run: async (c, cfg) => {
      const db = await getDb();
      const ex = await import("@/lib/actions/execute");
      const top = await db.select().from(s.actions).where(and(eq(s.actions.projectId, c.projectId), eq(s.actions.status, "suggested"), inArray(s.actions.kind, ["page_edit", "technical"]))).orderBy(s.actions.rank).limit(num(cfg.count, 2));
      let n = 0;
      for (const a of top) {
        try {
          await ex.executeAction(a.id, { mode: "one_shot", actor: "workflow" });
          n++;
        } catch {
          /* closed or not possible; next */
        }
      }
      return { done: true, summary: `Preparing ${n} change${n === 1 ? "" : "s"}`, output: { prepared: n } };
    },
  },
  social_scan: {
    label: "Check social",
    description: "Run every social monitor and label new posts.",
    config: z.object({}),
    run: async (c) => {
      const db = await getDb();
      const { runMonitor } = await import("@/lib/social");
      const mons = await db.select().from(s.socialMonitors).where(and(eq(s.socialMonitors.projectId, c.projectId), eq(s.socialMonitors.status, "active")));
      let added = 0;
      for (const m of mons) added += (await runMonitor(m.id)).added;
      return { done: true, summary: mons.length ? `${added} new posts from ${mons.length} monitor${mons.length === 1 ? "" : "s"}` : "No social monitors set up", output: { added } };
    },
  },
  draft_social_replies: {
    label: "Draft social replies",
    description: "Write replies for the best reply opportunities (5 credits each). Nothing is posted.",
    config: z.object({ count: z.number().optional() }),
    run: async (c, cfg) => {
      const { listPosts, draftReply } = await import("@/lib/social");
      const posts = (await listPosts(c.projectId, { status: "new", days: 7 })).filter((p) => !p.replyDraft).slice(0, num(cfg.count, 3));
      for (const p of posts) await draftReply(p.id);
      return { done: true, summary: `${posts.length} reply draft${posts.length === 1 ? "" : "s"}`, output: { drafted: posts.map((p) => p.id) } };
    },
  },
  suggest_prompts: {
    label: "Suggest prompts",
    description: "Mine new buyer questions from answers, search queries and threads, as suggestions to approve.",
    config: z.object({ count: z.number().optional() }),
    run: async (c, cfg) => {
      const { startSuggestions, runSuggestions } = await import("@/lib/services/suggestions");
      const sid = await startSuggestions(c.projectId, num(cfg.count, 10), { enqueueJob: false });
      const r = await runSuggestions(sid);
      return { done: true, summary: `${r?.added ?? 0} prompt suggestions`, output: { suggestionRunId: sid } };
    },
  },
  agent_task: {
    label: "Ask the agent",
    description: "Give the Citewise agent a task in plain words; the step waits for its reply.",
    config: z.object({ prompt: z.string() }),
    run: async (c, cfg) => {
      const db = await getDb();
      const agent = await import("@/lib/chat/agent");
      if (c.state.threadId) {
        const [t] = await db.select().from(s.chatThreads).where(eq(s.chatThreads.id, String(c.state.threadId)));
        if (t?.status === "running" || t?.status === "stopping") return { done: false, waitMs: 20_000 };
        const [last] = await db.select().from(s.chatMessages).where(and(eq(s.chatMessages.threadId, t.id), eq(s.chatMessages.role, "assistant"))).orderBy(desc(s.chatMessages.createdAt)).limit(1);
        return { done: true, summary: (last?.content ?? "").slice(0, 280), output: { threadId: t.id, reply: last?.content ?? "" } };
      }
      const [wf] = await db.select().from(s.workflows).where(eq(s.workflows.id, c.run.workflowId));
      const [owner] = await db.select().from(s.memberships).where(eq(s.memberships.workspaceId, c.workspaceId)).limit(1);
      const tid = await agent.createThread({ workspaceId: c.workspaceId, userId: owner.userId, projectId: c.projectId, source: "workflow", title: `${wf.name}: ${String(cfg.prompt).slice(0, 50)}` });
      await agent.sendMessage(tid, `${String(cfg.prompt)}\n\n(This runs inside the workflow "${wf.name}" with no one watching. Anything that sends, publishes, deletes or spends waits for approval in the app, so prepare drafts and say what you would do.)`);
      return { done: false, waitMs: 20_000, state: { threadId: tid } };
    },
  },
  approval: {
    label: "Wait for approval",
    description: "Pause until someone approves the run in Citewise.",
    config: z.object({ message: z.string().optional() }),
    run: async () => ({ done: true, summary: "Approved" }),
  },
  wait: {
    label: "Wait",
    description: "Pause for a number of hours, for example before measuring again.",
    config: z.object({ hours: z.number() }),
    run: async (c, cfg) => {
      const until = Number(c.state.waitUntil ?? 0);
      if (!until) return { done: false, waitMs: num(cfg.hours, 24) * 3_600_000, state: { waitUntil: Date.now() + num(cfg.hours, 24) * 3_600_000 } };
      if (Date.now() < until) return { done: false, waitMs: until - Date.now() };
      return { done: true, summary: `Waited ${num(cfg.hours, 24)} h` };
    },
  },
  digest: {
    label: "Send a digest",
    description: "Send a summary of this run (numbers and the work done) to everyone's notification channels.",
    config: z.object({ title: z.string().optional() }),
    run: async (c, cfg) => {
      const db = await getDb();
      const [wf] = await db.select().from(s.workflows).where(eq(s.workflows.id, c.run.workflowId));
      const lines = c.run.results.filter((r) => r.status === "succeeded" && r.summary).map((r) => `${stepLabel(wf.steps.find((x) => x.id === r.stepId))}: ${r.summary}`);
      await notify({ workspaceId: c.workspaceId, projectId: c.projectId, category: "insight", eventType: "workflow.digest", title: String(cfg.title ?? `${wf.name} digest`), message: lines.join("\n") || "Nothing new this time.", href: `/p/${c.projectId}/workflows/${wf.id}`, data: { workflowId: wf.id, workflowRunId: c.run.id } });
      return { done: true, summary: `Sent ${lines.length} line${lines.length === 1 ? "" : "s"}` };
    },
  },
};

export const stepLabel = (st?: WorkflowStep) => (st ? st.label || STEPS[st.type]?.label || st.type : "Step");

const step = (type: string, config: Record<string, unknown> = {}): WorkflowStep => ({ id: id("stp"), type, config });

export const RECIPES: { id: string; name: string; description: string; schedule: WorkflowSchedule; steps: () => WorkflowStep[]; approvalMode: "every_run" | "first_run" | "never" | "notify" }[] = [
  {
    id: "geo_loop",
    name: "GEO progression loop",
    description: "Weekly: scan, measure against the baseline, refresh the plan, draft the top pages and fixes, and send a digest.",
    schedule: { kind: "weekly", weekday: 1, time: "08:00" },
    approvalMode: "first_run",
    steps: () => [step("run_scan"), step("measure"), step("research"), step("draft_top_pages", { count: 2 }), step("prepare_fixes", { count: 2 }), step("digest", { title: "Weekly AI visibility progress" })],
  },
  {
    id: "weekly_digest",
    name: "Weekly digest",
    description: "Monday morning: measure the last 7 days and send the numbers.",
    schedule: { kind: "weekly", weekday: 1, time: "09:00" },
    approvalMode: "never",
    steps: () => [step("measure", { rangeDays: 7 }), step("digest")],
  },
  {
    id: "community_watch",
    name: "Community watch",
    description: "Daily: check social, draft replies to the best threads and send the list.",
    schedule: { kind: "daily", time: "10:00" },
    approvalMode: "never",
    steps: () => [step("social_scan"), step("draft_social_replies", { count: 3 }), step("digest", { title: "Threads worth a reply" })],
  },
  {
    id: "content_engine",
    name: "Content engine",
    description: "Weekly: find new buyer questions, draft the top pages after approval, and report.",
    schedule: { kind: "weekly", weekday: 2, time: "08:00" },
    approvalMode: "every_run",
    steps: () => [step("suggest_prompts", { count: 10 }), step("approval", { message: "Draft this week's pages?" }), step("draft_top_pages", { count: 3 }), step("digest")],
  },
  {
    id: "competitor_watch",
    name: "Competitor watch",
    description: "Weekly: scan, measure, and have the agent explain how competitors moved and what to do.",
    schedule: { kind: "weekly", weekday: 4, time: "08:00" },
    approvalMode: "never",
    steps: () => [step("run_scan"), step("measure"), step("agent_task", { prompt: "Compare this week's leaderboard with last week's. Which competitors gained, on which topics and engines, and which sources drove it? Suggest up to three plan items." }), step("digest")],
  },
];

export function nextRunAt(sch: WorkflowSchedule, tz: string, from = new Date()): Date | null {
  if (sch.kind === "manual") return null;
  if (sch.kind === "once") {
    const at = new Date(sch.at);
    return at > from ? at : null;
  }
  const target = hhmm(sch.time);
  // Walk forward minute by minute in 5-minute steps (at most 8 days)
  const stepMs = 5 * 60_000;
  let t = Math.ceil((from.getTime() + 60_000) / stepMs) * stepMs;
  for (let i = 0; i < (8 * 86_400_000) / stepMs; i++, t += stepMs) {
    const p = localParts(new Date(t), tz);
    if (p.minutes >= target && p.minutes < target + 5 && (sch.kind === "daily" || p.weekday === sch.weekday)) return new Date(t);
  }
  return null;
}

export async function createWorkflow(projectId: string, input: { name: string; description?: string; recipe?: string | null; steps: WorkflowStep[]; schedule: WorkflowSchedule; timezone?: string; approvalMode?: "every_run" | "first_run" | "never" | "notify" }) {
  for (const st of input.steps) if (!STEPS[st.type]) throw new Error(`Unknown step type ${st.type}`);
  const db = await getDb();
  const wid = id("wfl");
  const tz = input.timezone ?? "UTC";
  await db.insert(s.workflows).values({ id: wid, projectId, name: input.name, description: input.description ?? null, recipe: input.recipe ?? null, steps: input.steps, schedule: input.schedule, timezone: tz, approvalMode: input.approvalMode ?? "first_run", nextRunAt: nextRunAt(input.schedule, tz) });
  return wid;
}

export async function updateWorkflow(workflowId: string, patch: Partial<{ name: string; steps: WorkflowStep[]; schedule: WorkflowSchedule; timezone: string; approvalMode: "every_run" | "first_run" | "never" | "notify"; status: "active" | "paused" }>) {
  const db = await getDb();
  const [wf] = await db.select().from(s.workflows).where(eq(s.workflows.id, workflowId));
  if (!wf) throw new Error("No such workflow");
  for (const st of patch.steps ?? []) if (!STEPS[st.type]) throw new Error(`Unknown step type ${st.type}`);
  const sch = patch.schedule ?? wf.schedule;
  const tz = patch.timezone ?? wf.timezone;
  const status = patch.status ?? wf.status;
  await db.update(s.workflows).set({ ...patch, nextRunAt: status === "active" ? nextRunAt(sch, tz) : null }).where(eq(s.workflows.id, workflowId));
}

export async function startRun(workflowId: string, trigger: "manual" | "schedule" | "api" | "chat", opts: { replace?: boolean } = {}) {
  const db = await getDb();
  const [wf] = await db.select().from(s.workflows).where(eq(s.workflows.id, workflowId));
  if (!wf) throw new Error("No such workflow");
  const [active] = await db.select().from(s.workflowRuns).where(and(eq(s.workflowRuns.workflowId, workflowId), inArray(s.workflowRuns.status, ["queued", "running", "waiting", "waiting_approval"])));
  if (active) {
    if (!opts.replace) throw new WorkflowConflictError(active.id);
    await cancelRun(active.id);
  }
  const [p] = await db.select().from(s.projects).where(eq(s.projects.id, wf.projectId));
  const needsApproval = wf.approvalMode === "every_run" || (wf.approvalMode === "first_run" && wf.runCount === 0);
  const rid = id("wfr");
  await db.insert(s.workflowRuns).values({ id: rid, workflowId, projectId: wf.projectId, trigger, status: needsApproval ? "waiting_approval" : "queued", results: wf.steps.map((st) => ({ stepId: st.id, status: "pending" as const })) });
  await db.update(s.workflows).set({ lastRunAt: new Date(), runCount: wf.runCount + 1 }).where(eq(s.workflows.id, workflowId));
  if (needsApproval) await notify({ workspaceId: p.workspaceId, projectId: wf.projectId, category: "action_required", eventType: "workflow.approval", title: `Approve "${wf.name}"`, message: `${wf.steps.length} steps are ready to run.`, href: `/p/${wf.projectId}/workflows/${wf.id}`, data: { workflowId, workflowRunId: rid } });
  else {
    if (wf.approvalMode === "notify") await notify({ workspaceId: p.workspaceId, projectId: wf.projectId, category: "status_update", eventType: "workflow.started", title: `"${wf.name}" started`, message: `${wf.steps.length} steps`, href: `/p/${wf.projectId}/workflows/${wf.id}` });
    await enqueue("workflow", { runId: rid }, { maxAttempts: 1 });
  }
  return rid;
}

export async function approveRun(runId: string, userId: string) {
  const db = await getDb();
  const [run] = await db.select().from(s.workflowRuns).where(eq(s.workflowRuns.id, runId));
  if (!run || run.status !== "waiting_approval") throw new Error("This run is not waiting for approval.");
  // An approval step in the middle is passed by marking it done
  const results = run.results.map((r, i) => (i === run.stepIndex && r.status === "waiting" ? { ...r, status: "succeeded" as const, summary: "Approved", finishedAt: new Date().toISOString() } : r));
  const stepIndex = run.results[run.stepIndex]?.status === "waiting" ? run.stepIndex + 1 : run.stepIndex;
  await db.update(s.workflowRuns).set({ status: "queued", approvedBy: userId, results, stepIndex }).where(eq(s.workflowRuns.id, runId));
  await enqueue("workflow", { runId }, { maxAttempts: 1 });
}

export async function cancelRun(runId: string) {
  const db = await getDb();
  await db.update(s.workflowRuns).set({ status: "cancelled", finishedAt: new Date() }).where(and(eq(s.workflowRuns.id, runId), inArray(s.workflowRuns.status, ["queued", "running", "waiting", "waiting_approval", "failed"])));
}

// Resume a failed run from the step that failed.
export async function resumeRun(runId: string) {
  const db = await getDb();
  const [run] = await db.select().from(s.workflowRuns).where(eq(s.workflowRuns.id, runId));
  if (!run || run.status !== "failed") throw new Error("Only a failed run can be resumed.");
  const results = run.results.map((r, i) => (i === run.stepIndex ? { ...r, status: "pending" as const, error: undefined, attempts: 0 } : r));
  await db.update(s.workflowRuns).set({ status: "queued", error: null, results, finishedAt: null }).where(eq(s.workflowRuns.id, runId));
  await enqueue("workflow", { runId }, { maxAttempts: 1 });
}

const RETRIES = [30_000, 120_000, 600_000];

export async function advance(runId: string) {
  const db = await getDb();
  const [run] = await db.select().from(s.workflowRuns).where(eq(s.workflowRuns.id, runId));
  if (!run || !["queued", "running", "waiting"].includes(run.status)) return;
  const [wf] = await db.select().from(s.workflows).where(eq(s.workflows.id, run.workflowId));
  const [p] = await db.select().from(s.projects).where(eq(s.projects.id, run.projectId));
  const st = wf.steps[run.stepIndex];
  if (!st) {
    await db.update(s.workflowRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(s.workflowRuns.id, runId));
    return;
  }
  const results = [...run.results] as StepResult[];
  const cur: StepResult = { ...(results[run.stepIndex] ?? { stepId: st.id, status: "pending" }) };
  if (!cur.startedAt) cur.startedAt = new Date().toISOString();
  if (st.type === "approval" && cur.status !== "waiting") {
    results[run.stepIndex] = { ...cur, status: "waiting", summary: String(st.config.message ?? "Waiting for approval") };
    await db.update(s.workflowRuns).set({ status: "waiting_approval", results }).where(eq(s.workflowRuns.id, runId));
    await notify({ workspaceId: p.workspaceId, projectId: p.id, category: "action_required", eventType: "workflow.approval", title: `"${wf.name}" needs approval`, message: String(st.config.message ?? "Continue this run?"), href: `/p/${p.id}/workflows/${wf.id}`, data: { workflowId: wf.id, workflowRunId: runId } });
    return;
  }
  await db.update(s.workflowRuns).set({ status: "running", startedAt: run.startedAt ?? new Date() }).where(eq(s.workflowRuns.id, runId));
  const def = STEPS[st.type];
  const state = (run.context[st.id] as Record<string, unknown>) ?? {};
  try {
    const out = await def.run({ projectId: p.id, workspaceId: p.workspaceId, run: { ...run, results }, state }, st.config);
    if (!out.done) {
      results[run.stepIndex] = { ...cur, status: "running", summary: out.summary ?? cur.summary };
      await db.update(s.workflowRuns).set({ status: "waiting", results, context: { ...run.context, [st.id]: { ...state, ...(out.state ?? {}) } } }).where(eq(s.workflowRuns.id, runId));
      await enqueue("workflow", { runId }, { delayMs: out.waitMs, maxAttempts: 1 });
      return;
    }
    results[run.stepIndex] = { ...cur, status: "succeeded", summary: out.summary, output: out.output, finishedAt: new Date().toISOString(), error: undefined };
    const last = run.stepIndex + 1 >= wf.steps.length;
    await db.update(s.workflowRuns).set({ status: last ? "succeeded" : "queued", stepIndex: run.stepIndex + 1, results, ...(last ? { finishedAt: new Date() } : {}) }).where(eq(s.workflowRuns.id, runId));
    if (!last) await enqueue("workflow", { runId }, { maxAttempts: 1 });
    else await notify({ workspaceId: p.workspaceId, projectId: p.id, category: "completion", eventType: "workflow.completed", title: `"${wf.name}" finished`, message: results.map((r) => r.summary).filter(Boolean).slice(-3).join("; "), href: `/p/${p.id}/workflows/${wf.id}`, data: { workflowId: wf.id, workflowRunId: runId } });
  } catch (e) {
    const attempts = (cur.attempts ?? 0) + 1;
    const message = (e as Error).message.slice(0, 500);
    if (attempts <= RETRIES.length) {
      results[run.stepIndex] = { ...cur, status: "running", attempts, error: message };
      await db.update(s.workflowRuns).set({ status: "waiting", results }).where(eq(s.workflowRuns.id, runId));
      await enqueue("workflow", { runId }, { delayMs: RETRIES[attempts - 1], maxAttempts: 1 });
      return;
    }
    results[run.stepIndex] = { ...cur, status: "failed", attempts, error: message, finishedAt: new Date().toISOString() };
    await db.update(s.workflowRuns).set({ status: "failed", results, error: message, finishedAt: new Date() }).where(eq(s.workflowRuns.id, runId));
    await notify({ workspaceId: p.workspaceId, projectId: p.id, category: "error", eventType: "workflow.failed", title: `"${wf.name}" stopped at ${stepLabel(st)}`, message, href: `/p/${p.id}/workflows/${wf.id}`, data: { workflowId: wf.id, workflowRunId: runId } });
  }
}

export async function startDueWorkflows() {
  const db = await getDb();
  const due = await db.select().from(s.workflows).where(and(eq(s.workflows.status, "active"), lte(s.workflows.nextRunAt, new Date())));
  for (const wf of due) {
    await db.update(s.workflows).set({ nextRunAt: nextRunAt(wf.schedule, wf.timezone) }).where(eq(s.workflows.id, wf.id));
    await startRun(wf.id, "schedule").catch((e) => console.warn(`[workflows] ${wf.id}:`, (e as Error).message));
  }
}

// Turn a plain description into a workflow, asking clarifying questions
// first when the answer would change the steps.
const Design = z.object({
  questions: z.array(z.string()).describe("Up to 3 short questions, only if the answers change which steps or schedule to use. Empty when the request is clear."),
  name: z.string(),
  description: z.string(),
  schedule: z.object({ kind: z.enum(["manual", "daily", "weekly"]), time: z.string().describe("HH:MM 24h"), weekday: z.number().describe("0 Sunday to 6 Saturday; used for weekly") }),
  approvalMode: z.enum(["every_run", "first_run", "never", "notify"]),
  steps: z.array(z.object({ type: z.string(), label: z.string(), configJson: z.string().describe("JSON object with the step's settings, {} if none") })),
});

export async function designWorkflow(projectId: string, request: string, answers?: string) {
  const palette = Object.entries(STEPS).map(([k, v]) => `- ${k}: ${v.description} Settings: ${Object.keys(v.config.shape).join(", ") || "none"}`).join("\n");
  const recipes = RECIPES.map((r) => `- ${r.name}: ${r.steps().map((x) => x.type).join(" > ")}`).join("\n");
  const out = await llmJson({
    name: "workflow_design",
    tier: "smart",
    effort: "low",
    system: "You design automation workflows for an AI search visibility product, using only the step types listed. Prefer the tested recipes when they fit and change as little as needed. Put an approval step before anything that spends many credits. Never invent step types.",
    user: `Step types:\n${palette}\n\nTested recipes:\n${recipes}\n\nRequest: ${request}${answers ? `\n\nAnswers to your earlier questions: ${answers}` : ""}`,
    schema: Design,
    projectId,
  });
  const steps: WorkflowStep[] = out.steps
    .filter((x) => STEPS[x.type])
    .map((x) => {
      let config: Record<string, unknown> = {};
      try {
        config = JSON.parse(x.configJson);
      } catch {
        /* defaults */
      }
      return { id: id("stp"), type: x.type, label: x.label, config };
    });
  const schedule: WorkflowSchedule = out.schedule.kind === "manual" ? { kind: "manual" } : out.schedule.kind === "daily" ? { kind: "daily", time: out.schedule.time } : { kind: "weekly", time: out.schedule.time, weekday: out.schedule.weekday };
  return { questions: answers ? [] : out.questions.slice(0, 3), workflow: { name: out.name, description: out.description, steps, schedule, approvalMode: out.approvalMode } };
}

export async function progression(workflowId: string) {
  const db = await getDb();
  const runs = await db.select().from(s.workflowRuns).where(and(eq(s.workflowRuns.workflowId, workflowId), eq(s.workflowRuns.status, "succeeded"))).orderBy(s.workflowRuns.createdAt).limit(52);
  return runs
    .map((r) => {
      const m = r.results.map((x) => x.output as { visibility?: number | null; visibilityNum?: number; visibilityDen?: number; citationShare?: number | null } | undefined).find((o) => o && "visibility" in o);
      return m ? { at: (r.finishedAt ?? r.createdAt).toISOString().slice(0, 10), visibility: m.visibility ?? null, num: m.visibilityNum ?? 0, den: m.visibilityDen ?? 0, citationShare: m.citationShare ?? null } : null;
    })
    .filter(Boolean) as { at: string; visibility: number | null; num: number; den: number; citationShare: number | null }[];
}

