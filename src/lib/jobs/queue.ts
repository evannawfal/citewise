import { and, eq, lt, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { RetryLaterError } from "@/lib/providers/types";
import { kickWorker } from "./kick";

export type QueueName = "collect" | "finalize_run" | "research" | "execute_action" | "article" | "deliver_notification" | "verify_action" | "chat" | "flush_outbox" | "outreach" | "social" | "workflow" | "suggest_prompts" | "delivery" | "maintenance";

export async function enqueue(queue: QueueName, payload: Record<string, unknown>, opts: { delayMs?: number; maxAttempts?: number } = {}) {
  const db = await getDb();
  const jobId = id("job");
  await db.insert(s.jobs).values({
    id: jobId,
    queue,
    payload,
    maxAttempts: opts.maxAttempts ?? 4,
    runAfter: new Date(Date.now() + (opts.delayMs ?? 0)),
  });
  kickWorker();
  return jobId;
}

export async function enqueueMany(queue: QueueName, payloads: Record<string, unknown>[], opts: { maxAttempts?: number } = {}) {
  if (!payloads.length) return;
  const db = await getDb();
  const now = new Date();
  for (let i = 0; i < payloads.length; i += 500) {
    await db.insert(s.jobs).values(payloads.slice(i, i + 500).map((payload) => ({ id: id("job"), queue, payload, maxAttempts: opts.maxAttempts ?? 4, runAfter: now })));
  }
  kickWorker();
}

export type Job = typeof s.jobs.$inferSelect;

// Claim up to n due jobs. FOR UPDATE SKIP LOCKED lets several workers share
// the table safely on a real Postgres server.
export async function claim(queue: QueueName, n: number): Promise<Job[]> {
  if (n <= 0) return [];
  const db = await getDb();
  const res = await db.execute(sql`
    update jobs set status = 'running', locked_at = now(), attempts = attempts + 1
    where id in (
      select id from jobs
      where status = 'queued' and queue = ${queue} and run_after <= now()
      order by run_after, created_at
      limit ${n}
      for update skip locked
    )
    returning id`);
  const ids = ((res as unknown as { rows: { id: string }[] }).rows ?? (res as unknown as { id: string }[])).map((r) => r.id);
  if (!ids.length) return [];
  return db.select().from(s.jobs).where(sql`${s.jobs.id} in ${ids}`);
}

export async function complete(jobId: string) {
  const db = await getDb();
  await db.update(s.jobs).set({ status: "done", lockedAt: null }).where(eq(s.jobs.id, jobId));
}

// Retry with growing delays (2 s, 8 s, 30 s), then fail for good (section 4.1).
const BACKOFF = [2_000, 8_000, 30_000, 60_000];
// For a vendor that refuses a repeat sent too soon. Under a minute, so the
// worker that is running waits for it instead of leaving it to the next tick.
const SLOW_BACKOFF = [20_000, 40_000, 50_000];
// Keeps copies of one question from coming back at the same moment
const jitter = () => Math.random() * 5_000;

function retryDelay(attempts: number, err: unknown) {
  const waits = err instanceof RetryLaterError ? SLOW_BACKOFF : BACKOFF;
  return waits[Math.min(attempts - 1, waits.length - 1)] + (waits === SLOW_BACKOFF ? jitter() : 0);
}

export async function fail(job: Job, err: unknown, permanent = false): Promise<"retry" | "failed"> {
  const db = await getDb();
  const message = err instanceof Error ? err.message : String(err);
  if (!permanent && job.attempts < job.maxAttempts) {
    await db
      .update(s.jobs)
      .set({ status: "queued", lockedAt: null, error: message, runAfter: new Date(Date.now() + retryDelay(job.attempts, err)) })
      .where(eq(s.jobs.id, job.id));
    return "retry";
  }
  await db.update(s.jobs).set({ status: "failed", lockedAt: null, error: message }).where(eq(s.jobs.id, job.id));
  return "failed";
}

// Jobs left running by a crashed process go back on the queue, unless they
// have used every attempt: a job that always outlives the function would
// otherwise run, stall and requeue for ever.
export async function recoverStale() {
  const db = await getDb();
  const stale = and(eq(s.jobs.status, "running"), lt(s.jobs.lockedAt, new Date(Date.now() - 10 * 60_000)));
  const failed = await db
    .update(s.jobs)
    .set({ status: "failed", lockedAt: null, error: "Stopped without finishing on its last attempt (the worker was interrupted or the job ran too long)." })
    .where(and(stale, sql`${s.jobs.attempts} >= ${s.jobs.maxAttempts}`))
    .returning({ id: s.jobs.id, queue: s.jobs.queue });
  for (const j of failed) console.error(`[worker] ${j.queue} job ${j.id} failed: stopped without finishing on its last attempt`);
  await db.update(s.jobs).set({ status: "queued", lockedAt: null }).where(stale);
}

export async function resetAllRunning() {
  const db = await getDb();
  await db.update(s.jobs).set({ status: "queued", lockedAt: null }).where(eq(s.jobs.status, "running"));
}
