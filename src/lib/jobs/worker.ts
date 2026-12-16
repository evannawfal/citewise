import { and, eq, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { claim, complete, fail, recoverStale, resetAllRunning, type Job, type QueueName } from "./queue";
import { markDraining } from "./kick";
import { collectAnswer, createRun, finalizeRun, PreflightError, reportBlockedScan } from "@/lib/scans";

// Bounded concurrency per queue (NF06). Collection calls are slow and paid,
// so at most COLLECT_CONCURRENCY run at once.
const LIMITS: Record<QueueName, number> = {
  collect: Number(process.env.COLLECT_CONCURRENCY ?? 4),
  finalize_run: 1,
  research: 1,
  execute_action: 2,
  article: 2,
  deliver_notification: 4,
  verify_action: 2,
  chat: 3,
  flush_outbox: 1,
  outreach: 3,
  social: 2,
  workflow: 2,
  suggest_prompts: 1,
  delivery: 2,
  maintenance: 1,
};

const QUEUES = Object.keys(LIMITS) as QueueName[];

export async function handle(job: Job) {
  const p = job.payload as Record<string, string>;
  switch (job.queue as QueueName) {
    case "collect": {
      const r = await collectAnswer(p.answerId, job.attempts, job.maxAttempts);
      if (r === "retry") throw new Error("provider call failed; retrying");
      return;
    }
    case "finalize_run":
      return finalizeRun(p.runId);
    case "research": {
      const { runResearch } = await import("@/lib/research");
      return runResearch(p.researchRunId);
    }
    case "article": {
      const { writeArticle } = await import("@/lib/content/article");
      return writeArticle(p.contentId, { mode: (p.mode as "agent" | "one_shot") ?? "agent", instruction: p.instruction });
    }
    case "execute_action": {
      const ex = await import("@/lib/actions/execute");
      if (p.op === "prepare_change") return ex.prepareChange(p.changeId);
      if (p.op === "draft_pitch") return ex.draftPitch(p.actionId);
      return;
    }
    case "verify_action": {
      const ex = await import("@/lib/actions/execute");
      return ex.verifyAction(p.actionId);
    }
    case "chat": {
      const { runThread } = await import("@/lib/chat/agent");
      return runThread(p.threadId);
    }
    case "flush_outbox": {
      const { flushOutbox } = await import("@/lib/notify");
      return flushOutbox();
    }
    case "outreach": {
      const o = await import("@/lib/outreach/campaigns");
      if (p.op === "draft") return o.draftMessage(p.messageId);
      if (p.op === "send") return o.sendOne(p.messageId);
      if (p.op === "sync") return o.syncInbox(p.inboxId);
      return;
    }
    case "social": {
      const { runMonitor } = await import("@/lib/social");
      await runMonitor(p.monitorId);
      return;
    }
    case "workflow": {
      const { advance } = await import("@/lib/workflows");
      return advance(p.runId);
    }
    case "suggest_prompts": {
      const { runSuggestions } = await import("@/lib/services/suggestions");
      await runSuggestions(p.runId);
      return;
    }
    case "delivery": {
      const d = await import("@/lib/content/delivery");
      return d.runDelivery(p.deliveryId);
    }
    case "maintenance":
      return periodic();
    case "deliver_notification": {
      const { deliver } = await import("@/lib/notify");
      return deliver(p.notificationId, p.webhookId);
    }
  }
}

// Claim and start as many jobs as the limits allow. Returns the promises
// of the jobs it started.
async function tick(active: Record<QueueName, number>): Promise<Promise<void>[]> {
  const started: Promise<void>[] = [];
  for (const q of QUEUES) {
    const free = LIMITS[q] - active[q];
    if (free <= 0) continue;
    const jobs = await claim(q, free);
    for (const job of jobs) {
      active[q]++;
      started.push(
        handle(job)
          .then(() => complete(job.id))
          .catch(async (e) => {
            const outcome = await fail(job, e);
            if (outcome === "failed") console.error(`[worker] ${q} job ${job.id} failed:`, (e as Error).message);
          })
          .finally(() => {
            active[q]--;
          }),
      );
    }
  }
  return started;
}

const emptyActive = (): Record<QueueName, number> => Object.fromEntries(QUEUES.map((q) => [q, 0])) as Record<QueueName, number>;

// Start scheduled scans that are due. nextScanAt comes from each project's
// own last scan, so start times are naturally staggered.
// Housekeeping that runs with the scheduler: credit cycles, follow-ups,
// inbox sync, social monitors, workflows, deliveries, Search Console.
export async function periodic() {
  const tasks: [string, () => Promise<unknown>][] = [
    ["credits", async () => (await import("@/lib/credits")).resetDueAllowances()],
    ["outbox", async () => (await import("@/lib/notify")).flushOutbox()],
    ["workflows", async () => (await import("@/lib/workflows")).startDueWorkflows()],
    ["social", async () => (await import("@/lib/social")).runDueMonitors()],
    ["inboxes", async () => (await import("@/lib/outreach/campaigns")).syncAllInboxes()],
    ["deliveries", async () => (await import("@/lib/content/delivery")).pollDeliveries()],
    ["site_changes", async () => (await import("@/lib/content/delivery")).pollSiteChanges()],
    ["sent_rechecks", async () => (await import("@/lib/actions/execute")).queueSentRechecks()],
    ["autopublish", async () => (await import("@/lib/content/delivery")).runAutoPublish()],
    ["claims", async () => (await import("@/lib/content/opportunities")).expireClaims()],
    ["gsc", async () => (await import("@/lib/gsc")).syncDueSearchConsole()],
    ["agent_connect", async () => (await import("@/lib/agent-connect")).purgeExpired()],
    ["limits", async () => (await import("@/lib/api/http")).purgeLimits()],
    ["batch_poll", async () => (await import("@/lib/batch")).pollBatches()],
    ["batch_submit", async () => (await import("@/lib/batch")).submitPending()],
    ["oauth_clients", async () => (await import("@/lib/oauth")).purgeUnusedClients()],
    ["reanalyze", async () => (await import("@/lib/analyzer")).reanalyzeStale()],
    ["demand", async () => (await import("@/lib/services/category")).measureDueDemand()],
  ];
  for (const [name, fn] of tasks) await fn().catch((e) => console.warn(`[periodic] ${name}:`, (e as Error).message));
}

export async function schedule() {
  const db = await getDb();
  const due = await db
    .select({ id: s.projects.id })
    .from(s.projects)
    .where(and(isNotNull(s.projects.nextScanAt), lte(s.projects.nextScanAt, new Date()), ne(s.projects.cadence, "manual"), eq(s.projects.setupState, "active")));
  for (const p of due) {
    const running = await db
      .select({ id: s.visibilityRuns.id })
      .from(s.visibilityRuns)
      .where(and(eq(s.visibilityRuns.projectId, p.id), inArray(s.visibilityRuns.status, ["queued", "running"])));
    if (running.length) continue;
    try {
      await createRun(p.id, "schedule");
    } catch (e) {
      console.warn(`[scheduler] ${p.id}:`, (e as Error).message);
      // Push the next attempt out an hour so a misconfigured project does not spin
      await db.update(s.projects).set({ nextScanAt: new Date(Date.now() + 3_600_000) }).where(eq(s.projects.id, p.id));
      if (e instanceof PreflightError) await reportBlockedScan(p.id, e.message);
    }
  }
}

// ---------------------------------------------------------------------------
// Long-running mode (local, or any always-on host)
// ---------------------------------------------------------------------------
const g = globalThis as unknown as { __vaylWorker?: boolean };

export async function startWorker(opts: { label: string }) {
  if (g.__vaylWorker) return;
  g.__vaylWorker = true;
  await getDb();
  // In a single process every running job was ours, so all can be requeued
  if (process.env.DATABASE_URL) await recoverStale();
  else await resetAllRunning();
  console.log(`[worker] started (${opts.label})`);
  const active = emptyActive();
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await tick(active);
    } catch (e) {
      console.error("[worker] tick error", e);
    } finally {
      busy = false;
    }
  }, 750);
  setInterval(() => schedule().catch((e) => console.error("[scheduler]", e)), 60_000);
  setInterval(() => periodic().catch((e) => console.error("[periodic]", e)), 5 * 60_000);
  setInterval(() => recoverStale().catch(() => {}), 5 * 60_000);
}

// ---------------------------------------------------------------------------
// Serverless mode: drain the queue within one invocation's time budget.
// A lease makes sure only one drain runs at a time.
// ---------------------------------------------------------------------------
const LEASE = "drain";

async function acquireLease(holder: string, seconds: number) {
  const db = await getDb();
  const until = new Date(Date.now() + seconds * 1000);
  const res = await db.execute(sql`
    insert into worker_leases (name, holder, expires_at) values (${LEASE}, ${holder}, ${until})
    on conflict (name) do update set holder = excluded.holder, expires_at = excluded.expires_at
    where worker_leases.expires_at < now()
    returning holder`);
  const rows = (res as unknown as { rows?: { holder: string }[] }).rows ?? (res as unknown as { holder: string }[]);
  return rows.length > 0;
}

async function releaseLease(holder: string) {
  const db = await getDb();
  await db.update(s.workerLeases).set({ expiresAt: new Date(0) }).where(and(eq(s.workerLeases.name, LEASE), eq(s.workerLeases.holder, holder)));
}

export async function pendingJobs() {
  const db = await getDb();
  const [r] = await db
    .select({
      due: sql<number>`count(*) filter (where ${s.jobs.runAfter} <= now())::int`,
      soon: sql<number>`count(*) filter (where ${s.jobs.runAfter} <= now() + interval '60 seconds')::int`,
      all: sql<number>`count(*)::int`,
    })
    .from(s.jobs)
    .where(eq(s.jobs.status, "queued"));
  return { due: Number(r?.due ?? 0), soon: Number(r?.soon ?? 0), all: Number(r?.all ?? 0) };
}

// Returns how many jobs are due within a minute, for another drain to pick up.
export async function drain(budgetMs: number): Promise<{ ran: boolean; remaining: number }> {
  const holder = id("drn");
  if (!(await acquireLease(holder, Math.ceil(budgetMs / 1000) + 60))) return { ran: false, remaining: 0 };
  markDraining(true);
  const deadline = Date.now() + budgetMs;
  // Stop starting new jobs early enough for a slow one to finish in time
  const startCutoff = deadline - Number(process.env.DRAIN_JOB_HEADROOM_MS ?? 120_000);
  const active = emptyActive();
  const inFlight = new Set<Promise<void>>();
  try {
    await recoverStale();
    while (Date.now() < deadline) {
      if (Date.now() < startCutoff) {
        for (const p of await tick(active)) {
          inFlight.add(p);
          p.catch((e) => console.error("[worker] job error", e)).finally(() => inFlight.delete(p));
        }
      }
      if (!inFlight.size) {
        const pending = await pendingJobs();
        // Jobs due later (slow vendor polls) are left for the scheduled tick
        if (!pending.soon || Date.now() >= startCutoff) break;
      }
      await new Promise((r) => setTimeout(r, 750));
    }
    await Promise.allSettled([...inFlight]);
  } finally {
    markDraining(false);
    await releaseLease(holder);
  }
  return { ran: true, remaining: (await pendingJobs()).soon };
}
