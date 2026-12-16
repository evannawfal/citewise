import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { PlatformId, RunSettings } from "@/db/schema";
import { id } from "@/lib/ids";
import { enqueue, enqueueMany } from "@/lib/jobs/queue";
import { adapterFor, PermanentProviderError, RetryLaterError, TaskFailedError, VendorAccountError, type ProviderResult } from "@/lib/providers";
import { assertBrightDataAllowance, BRIGHTDATA_SUFFIX } from "@/lib/providers/brightdata";
import { engineModel, resolveEngineModel } from "@/lib/engine-models";
import { platformConfigured, platformInfo } from "@/lib/platforms";
import { scanProblems } from "@/lib/preflight";
import { ANALYZER_VERSION, analyzeAnswer } from "@/lib/analyzer";
import { CADENCE_DAYS } from "@/lib/plans";
import { notify } from "@/lib/notify";

export class ConflictError extends Error {}

// The scan was refused before any question was sent
export class PreflightError extends ConflictError {}

// Hard caps from section 4.6: one run at a time per project, and a daily cap.
const MAX_RUNS_PER_DAY = Number(process.env.MAX_RUNS_PER_DAY ?? 6);

export function activePlatforms(project: { platforms: PlatformId[]; isDemo: boolean }): PlatformId[] {
  if (project.isDemo) return project.platforms;
  return project.platforms.filter((p) => platformConfigured(p));
}

async function assertIdle(projectId: string) {
  const db = await getDb();
  const running = await db
    .select({ id: s.visibilityRuns.id })
    .from(s.visibilityRuns)
    .where(and(eq(s.visibilityRuns.projectId, projectId), inArray(s.visibilityRuns.status, ["queued", "running"])));
  if (running.length) throw new ConflictError("A scan is already running for this project.");
}

export async function createRun(projectId: string, trigger: "manual" | "schedule" | "api" | "onboarding") {
  const db = await getDb();
  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, projectId));
  if (!project) throw new Error("Project not found");

  await assertIdle(projectId);

  const since = new Date(Date.now() - 86_400_000);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.visibilityRuns)
    .where(and(eq(s.visibilityRuns.projectId, projectId), sql`${s.visibilityRuns.createdAt} > ${since}`));
  if (!project.isDemo && Number(n) >= MAX_RUNS_PER_DAY) throw new ConflictError(`The daily scan cap (${MAX_RUNS_PER_DAY}) has been reached for this project.`);

  const platforms = activePlatforms(project);
  if (!platforms.length) throw new PreflightError(`None of this project's engines is connected. ${project.platforms.map((p) => `${platformInfo(p).label} needs ${platformInfo(p).requires}`).join("; ")}.`);

  const live = await db
    .select({ promptId: s.prompts.id, versionId: s.prompts.currentVersionId, intent: s.prompts.intent })
    .from(s.prompts)
    .where(and(eq(s.prompts.projectId, projectId), eq(s.prompts.status, "active")));
  const promptRows = live.filter((p) => p.versionId);
  if (!promptRows.length) throw new ConflictError("There are no active prompts to scan.");

  const settings: RunSettings = {
    repetitions: project.repetitions,
    models: Object.fromEntries(platforms.map((p) => [p, project.isDemo ? "demo-sample" : resolveEngineModel(p, project.engineModels)])),
    analyzerVersion: ANALYZER_VERSION,
    locale: project.locale,
  };
  const runId = id("run");
  const answerRows: (typeof s.answers.$inferInsert)[] = [];
  for (const p of promptRows)
    for (const platform of platforms)
      for (let rep = 1; rep <= repsFor(p.intent, project.repetitions); rep++)
        answerRows.push({ id: id("ans"), runId, projectId, promptId: p.promptId, promptVersionId: p.versionId!, platform, repetition: rep, status: "queued" });

  if (!project.isDemo) {
    const perEngine = Object.fromEntries(platforms.map((p) => [p, answerRows.filter((a) => a.platform === p).length]));
    const problems = await scanProblems(perEngine, settings.models, isUrgent(trigger));
    if (problems.length) throw new PreflightError(`The scan was not started. ${problems.join(" ")}`);
    // The vendor checks take a moment, long enough for a second click
    await assertIdle(projectId);
  }

  await db.transaction(async (tx) => {
    await tx.insert(s.visibilityRuns).values({
      id: runId,
      projectId,
      trigger,
      status: "queued",
      platforms,
      promptVersionIds: promptRows.map((p) => p.versionId!),
      settings,
      expectedTotal: answerRows.length,
    });
    for (let i = 0; i < answerRows.length; i += 500) await tx.insert(s.answers).values(answerRows.slice(i, i + 500));
  });
  // Google sometimes shows Bright Data a check instead of results. Those calls
  // are not charged, so they get more tries than the rest.
  const isOverview = (a: (typeof answerRows)[number]) => a.platform === "google_ai_overview";
  const payload = (a: (typeof answerRows)[number]) => ({ answerId: a.id });
  await enqueueMany("collect", answerRows.filter((a) => !isOverview(a)).map(payload));
  await enqueueMany("collect", answerRows.filter(isOverview).map(payload), { maxAttempts: 6 });
  return { runId, expectedTotal: answerRows.length, expectedMinutes: Math.max(1, Math.ceil(answerRows.length / 4 / 2)) };
}

// Repetitions steady the reading where it decides something: questions a
// buyer asks while choosing. Awareness and use-case questions run once, so
// three repetitions cost about half as much as tripling every prompt.
export const REPEATED_INTENTS = ["purchase", "comparison", "alternatives"] as const;
export function repsFor(intent: string, repetitions: number) {
  return (REPEATED_INTENTS as readonly string[]).includes(intent) ? repetitions : 1;
}

// A queued vendor task we are waiting on, kept on the answer row so a retried
// job polls the same task instead of paying for a new one.
type PendingTask = { taskId: string; submittedAt: number; submitCost: number | null; tries?: number };

// Scans someone is watching pay for the faster vendor queue
const isUrgent = (trigger: string) => trigger !== "schedule";

// One provider call, or one step of a queued one. Returns "retry" when the
// caller should try again.
export async function collectAnswer(answerId: string, attempt: number, maxAttempts: number): Promise<"done" | "retry"> {
  const db = await getDb();
  const [a] = await db.select().from(s.answers).where(eq(s.answers.id, answerId));
  if (!a || (a.status !== "queued" && a.status !== "running")) return "done";
  const [run] = await db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.id, a.runId));
  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, a.projectId));
  const [pv] = await db.select().from(s.promptVersions).where(eq(s.promptVersions.id, a.promptVersionId));
  if (run.status === "queued") await db.update(s.visibilityRuns).set({ status: "running", startedAt: new Date() }).where(eq(s.visibilityRuns.id, run.id));

  // The model frozen on the scan, so changing settings never splits one
  const model = run.settings.models[a.platform];
  await db.update(s.answers).set({ status: "running", attempts: attempt, model }).where(eq(s.answers.id, a.id));
  const adapter = adapterFor(a.platform, { demo: project.isDemo, model });
  const opts = { locale: project.locale, market: project.market, model, urgent: isUrgent(run.trigger) };
  const pending = (a.raw as { pendingTask?: PendingTask } | null)?.pendingTask;
  const queued = !!(adapter.submit && adapter.poll && (pending || adapter.queueEnabled?.() !== false));
  const started = pending?.submittedAt ?? Date.now();
  const submit = async (tries: number) => {
    const t = await adapter.submit!(pv.text, opts);
    const task: PendingTask = { taskId: t.taskId, submittedAt: Date.now(), submitCost: t.costUsd, tries };
    await db.update(s.answers).set({ raw: { pendingTask: task }, error: null }).where(eq(s.answers.id, a.id));
    await enqueue("collect", { answerId: a.id }, { delayMs: adapter.pollDelayMs?.(opts) ?? 30_000 });
  };
  try {
    if (!pending && model?.endsWith(BRIGHTDATA_SUFFIX)) await assertBrightDataAllowance(a.id);
    let r: ProviderResult;
    if (!queued) {
      r = await adapter.collect(pv.text, opts);
    } else if (!pending) {
      await submit(1);
      return "done";
    } else {
      let got: ProviderResult | null;
      try {
        got = await adapter.poll!(pending.taskId);
      } catch (e) {
        if (!(e instanceof TaskFailedError)) throw e;
        // Each poll is a new job, so the count of tasks lives on the answer
        const tries = pending.tries ?? 1;
        if (tries >= 3) throw new PermanentProviderError(e.message);
        await submit(tries + 1);
        return "done";
      }
      if (!got) {
        const maxWait = adapter.maxWaitMs?.(opts) ?? 30 * 60_000;
        if (Date.now() - pending.submittedAt > maxWait) {
          const tries = pending.tries ?? 1;
          if (!adapter.replaceStale || tries >= 3) throw new PermanentProviderError(`The vendor did not return an answer within ${Math.round(maxWait / 60_000)} minutes`);
          await submit(tries + 1);
          return "done";
        }
        await enqueue("collect", { answerId: a.id }, { delayMs: adapter.pollDelayMs?.(opts) ?? 30_000 });
        return "done";
      }
      r = { ...got, costUsd: (got.costUsd ?? 0) + (pending.submitCost ?? 0) || null };
    }
    const status = !r.text.trim() || r.citations.length === 0 ? "succeeded_no_citations" : "succeeded";
    await db
      .update(s.answers)
      .set({
        status,
        text: r.text,
        raw: { response: r.raw, _citations: r.citations },
        searchPerformed: r.searchPerformed,
        model: r.model,
        latencyMs: Date.now() - started,
        inputTokens: r.inputTokens ?? null,
        outputTokens: r.outputTokens ?? null,
        costUsd: r.costUsd ?? null,
        observedAt: new Date(),
        error: null,
      })
      .where(eq(s.answers.id, a.id));
    try {
      // Nobody is waiting on a scheduled scan, so its model labels go
      // through the half-price batch and arrive within hours
      const { batchEnabled } = await import("@/lib/batch");
      await analyzeAnswer(a.id, undefined, { defer: run.trigger === "schedule" && batchEnabled() });
    } catch (e) {
      console.error(`[scan] analysis failed for ${a.id}`, e);
    }
  } catch (e) {
    const permanent = e instanceof PermanentProviderError;
    if (!permanent && attempt < maxAttempts) {
      await db.update(s.answers).set({ status: "queued", error: (e as Error).message }).where(eq(s.answers.id, a.id));
      // The queue reads the wait from the error
      if (e instanceof RetryLaterError) throw e;
      return "retry";
    }
    // Failures are stored as failures, never as "brand absent" (F09)
    await db
      .update(s.answers)
      .set({ status: "failed", error: (e as Error).message.slice(0, 2000), latencyMs: Date.now() - started, observedAt: new Date() })
      .where(eq(s.answers.id, a.id));
    if (e instanceof VendorAccountError) await stopVendor(run, a.platform, (e as Error).message);
  }
  await maybeFinalize(a.runId);
  return "done";
}

const NOT_ASKED = "Not asked: ";

// The vendor refused the account, so the run's remaining questions for it
// would fail too. Tasks already submitted are still collected.
async function stopVendor(run: typeof s.visibilityRuns.$inferSelect, platform: PlatformId, reason: string) {
  const needs = (p: PlatformId) => engineModel(p, run.settings.models[p] ?? "")?.needs;
  const same = run.platforms.filter((p) => p === platform || (needs(p) && needs(p) === needs(platform)));
  const db = await getDb();
  await db
    .update(s.answers)
    .set({ status: "failed", error: (NOT_ASKED + reason).slice(0, 2000), observedAt: new Date() })
    .where(and(eq(s.answers.runId, run.id), eq(s.answers.status, "queued"), inArray(s.answers.platform, same), sql`${s.answers.raw} -> 'pendingTask' is null`));
}

async function maybeFinalize(runId: string) {
  const db = await getDb();
  const [{ open }] = await db
    .select({ open: sql<number>`count(*)::int` })
    .from(s.answers)
    .where(and(eq(s.answers.runId, runId), inArray(s.answers.status, ["queued", "running"])));
  if (Number(open) === 0) await enqueue("finalize_run", { runId });
}

export async function finalizeRun(runId: string) {
  const db = await getDb();
  const [run] = await db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.id, runId));
  if (!run || run.status === "complete" || run.status === "partial" || run.status === "failed") return;
  const counts = await db
    .select({ status: s.answers.status, n: sql<number>`count(*)::int`, cost: sql<number>`coalesce(sum(${s.answers.costUsd}),0)` })
    .from(s.answers)
    .where(eq(s.answers.runId, runId))
    .groupBy(s.answers.status);
  const by = Object.fromEntries(counts.map((c) => [c.status, Number(c.n)]));
  if ((by.queued ?? 0) + (by.running ?? 0) > 0) return;
  const failed = by.failed ?? 0;
  const ok = (by.succeeded ?? 0) + (by.succeeded_no_citations ?? 0);
  const status = ok === 0 ? "failed" : failed > 0 ? "partial" : "complete";
  const cost = counts.reduce((t, c) => t + Number(c.cost), 0);
  const now = new Date();
  await db.update(s.visibilityRuns).set({ status, finishedAt: now, costUsd: cost }).where(eq(s.visibilityRuns.id, runId));

  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, run.projectId));
  const days = CADENCE_DAYS[project.cadence];
  const nextScanAt = days ? new Date(now.getTime() + days * 86_400_000) : null;
  await db
    .update(s.projects)
    .set({ lastScanAt: now, nextScanAt, setupState: project.setupState === "setup" && ok > 0 ? "active" : project.setupState })
    .where(eq(s.projects.id, project.id));

  const scheduled = run.trigger === "schedule";
  await notify({
    workspaceId: project.workspaceId,
    projectId: project.id,
    category: status === "failed" ? "error" : "completion",
    eventType: status === "failed" ? "geo.scan.failed" : "geo.scan.completed",
    title: status === "failed" ? `${project.name}: ${scheduled ? "scheduled scan" : "scan"} failed` : status === "partial" ? "Scan finished with failures" : "Scan finished",
    message:
      status === "failed"
        ? `None of the ${run.expectedTotal} answers could be collected. ${sentence((await failureReason(runId)) ?? "The errors are on the scans page")}${scheduled && nextScanAt ? ` The next scan is due ${nextScanAt.toISOString().slice(0, 10)}, or run one now once this is fixed.` : ""}`
        : `${ok} of ${run.expectedTotal} answers collected${failed ? `, ${failed} failed` : ""}.`,
    href: `/p/${project.id}/runs`,
  });

  // The first successful scan starts the first research run (free)
  if (ok > 0) {
    const prior = await db.select({ id: s.researchRuns.id }).from(s.researchRuns).where(eq(s.researchRuns.projectId, project.id)).limit(1);
    if (!prior.length) {
      const { startResearch } = await import("@/lib/research");
      await startResearch(project.id, "first_scan");
    }
  }
}

const sentence = (t: string) => (/[.!?]$/.test(t) ? t : `${t}.`);

// The most common error in a run
export async function failureReason(runId: string): Promise<string | null> {
  const db = await getDb();
  const error = sql<string>`left(regexp_replace(${s.answers.error}, ${"^" + NOT_ASKED}, ''), 300)`;
  const [r] = await db
    .select({ error })
    .from(s.answers)
    .where(and(eq(s.answers.runId, runId), eq(s.answers.status, "failed"), sql`${s.answers.error} is not null`))
    .groupBy(sql`1`)
    .orderBy(sql`count(*) desc`)
    .limit(1);
  return r?.error ?? null;
}

// A scheduled scan that was refused has nobody watching. The scheduler tries
// again every hour, so the owner hears about it once a day.
export async function reportBlockedScan(projectId: string, reason: string) {
  const db = await getDb();
  const [told] = await db
    .select({ id: s.notifications.id })
    .from(s.notifications)
    .where(and(eq(s.notifications.projectId, projectId), eq(s.notifications.eventType, "geo.scan.blocked"), gt(s.notifications.createdAt, new Date(Date.now() - 86_400_000))))
    .limit(1);
  if (told) return;
  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, projectId));
  await notify({
    workspaceId: project.workspaceId,
    projectId,
    category: "error",
    eventType: "geo.scan.blocked",
    title: `${project.name}: scheduled scan did not start`,
    message: `${reason} It is tried again every hour.`,
    href: `/p/${projectId}/runs`,
  });
}

export async function latestRuns(projectId: string, limit = 20) {
  const db = await getDb();
  return db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.projectId, projectId)).orderBy(desc(s.visibilityRuns.createdAt)).limit(limit);
}

export async function runProgress(runId: string) {
  const db = await getDb();
  const rows = await db
    .select({ status: s.answers.status, platform: s.answers.platform, n: sql<number>`count(*)::int` })
    .from(s.answers)
    .where(eq(s.answers.runId, runId))
    .groupBy(s.answers.status, s.answers.platform);
  const total = rows.reduce((t, r) => t + Number(r.n), 0);
  const pending = rows.filter((r) => r.status === "queued" || r.status === "running").reduce((t, r) => t + Number(r.n), 0);
  const failed = rows.filter((r) => r.status === "failed").reduce((t, r) => t + Number(r.n), 0);
  const platforms: Record<string, { total: number; failed: number; pending: number }> = {};
  for (const r of rows) {
    const p = (platforms[r.platform] ??= { total: 0, failed: 0, pending: 0 });
    p.total += Number(r.n);
    if (r.status === "failed") p.failed += Number(r.n);
    if (r.status === "queued" || r.status === "running") p.pending += Number(r.n);
  }
  return { total, pending, failed, done: total - pending, platforms };
}
