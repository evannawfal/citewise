import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";

// Work credits live in two buckets. Plan credits (allowance) reset every
// billing cycle; purchased credits never expire. Spending draws from the
// allowance first, so a top-up is only touched once the month's credits
// are gone. Every movement is a ledger row; balances are sums.

export class InsufficientCreditsError extends Error {
  constructor(public needed: number, public balance: number) {
    super(`This needs ${needed} credits and the workspace has ${balance}.`);
  }
}

type Bucket = "allowance" | "purchased";

async function bucketBalances(workspaceId: string): Promise<Record<Bucket, number>> {
  const db = await getDb();
  const rows = await db
    .select({ bucket: s.creditLedger.bucket, total: sql<number>`coalesce(sum(${s.creditLedger.delta}), 0)::int` })
    .from(s.creditLedger)
    .where(eq(s.creditLedger.workspaceId, workspaceId))
    .groupBy(s.creditLedger.bucket);
  const out: Record<Bucket, number> = { allowance: 0, purchased: 0 };
  for (const r of rows) out[r.bucket] = Number(r.total);
  return out;
}

export async function balance(workspaceId: string): Promise<number> {
  const b = await bucketBalances(workspaceId);
  return Math.max(0, b.allowance) + Math.max(0, b.purchased);
}

export async function grant(workspaceId: string, amount: number, description: string, kind: "allowance" | "topup" = "allowance") {
  const db = await getDb();
  await db.insert(s.creditLedger).values({ id: id("crd"), workspaceId, delta: amount, kind, bucket: kind === "topup" ? "purchased" : "allowance", description, operation: kind });
}

export async function ensure(workspaceId: string, amount: number) {
  const b = await balance(workspaceId);
  if (b < amount) throw new InsufficientCreditsError(amount, b);
}

// Split an amount across buckets, allowance first.
async function split(workspaceId: string, amount: number) {
  const b = await bucketBalances(workspaceId);
  const fromAllowance = Math.min(amount, Math.max(0, b.allowance));
  return { allowance: fromAllowance, purchased: amount - fromAllowance };
}

async function debit(workspaceId: string, amount: number, kind: "charge" | "hold", description: string, refId?: string, operation?: string) {
  if (amount <= 0) return;
  const db = await getDb();
  const parts = await split(workspaceId, amount);
  for (const bucket of ["allowance", "purchased"] as const) {
    if (parts[bucket] > 0) await db.insert(s.creditLedger).values({ id: id("crd"), workspaceId, delta: -parts[bucket], kind, bucket, description, refId, operation: operation ?? null });
  }
}

export async function charge(workspaceId: string, amount: number, description: string, refId?: string, operation?: string) {
  await debit(workspaceId, amount, "charge", description, refId, operation);
}

// Holds reserve the most a job can cost before it starts, so two jobs
// started together cannot overspend. settle() releases the hold and charges
// what the work really used (nothing if it produced nothing).
export async function hold(workspaceId: string, amount: number, refId: string, description: string) {
  await ensure(workspaceId, amount);
  await debit(workspaceId, amount, "hold", `Held: ${description}`, refId, "hold");
}

export async function release(workspaceId: string, refId: string) {
  const db = await getDb();
  const held = await db.select().from(s.creditLedger).where(and(eq(s.creditLedger.workspaceId, workspaceId), eq(s.creditLedger.refId, refId), inArray(s.creditLedger.kind, ["hold", "release"])));
  const net: Record<Bucket, number> = { allowance: 0, purchased: 0 };
  for (const h of held) net[h.bucket] += h.delta;
  for (const bucket of ["allowance", "purchased"] as const) {
    if (net[bucket] < 0) await db.insert(s.creditLedger).values({ id: id("crd"), workspaceId, delta: -net[bucket], kind: "release", bucket, description: "Hold released", refId, operation: "release" });
  }
}

export async function settle(workspaceId: string, refId: string, actual: number, description: string, operation?: string) {
  await release(workspaceId, refId);
  if (actual > 0) await charge(workspaceId, actual, description, refId, operation);
}

// Start a new cycle: unspent plan credits expire, the monthly allowance is
// granted again. Purchased credits are untouched.
export async function resetAllowance(workspaceId: string, monthly: number, now = new Date()) {
  const db = await getDb();
  const b = await bucketBalances(workspaceId);
  if (b.allowance > 0) await db.insert(s.creditLedger).values({ id: id("crd"), workspaceId, delta: -b.allowance, kind: "expire", bucket: "allowance", description: "Unused plan credits expired", operation: "expire" });
  await grant(workspaceId, monthly, "Monthly plan credits");
  const next = new Date(now);
  next.setUTCMonth(next.getUTCMonth() + 1);
  await db.update(s.workspaces).set({ creditsResetAt: next }).where(eq(s.workspaces.id, workspaceId));
}

export async function resetDueAllowances() {
  const db = await getDb();
  const due = await db.select().from(s.workspaces).where(sql`${s.workspaces.creditsResetAt} is null or ${s.workspaces.creditsResetAt} <= now()`);
  for (const w of due) {
    if (!w.creditsResetAt) {
      // First sight of a workspace: the cycle runs a month from its creation
      const next = new Date(w.createdAt);
      while (next <= new Date()) next.setUTCMonth(next.getUTCMonth() + 1);
      await db.update(s.workspaces).set({ creditsResetAt: next }).where(eq(s.workspaces.id, w.id));
      continue;
    }
    await resetAllowance(w.id, w.plan.monthlyCredits);
  }
}

export async function recentCharges(workspaceId: string, limit = 25) {
  const db = await getDb();
  return db.select().from(s.creditLedger).where(eq(s.creditLedger.workspaceId, workspaceId)).orderBy(desc(s.creditLedger.createdAt)).limit(limit);
}

export async function creditSummary(workspaceId: string) {
  const db = await getDb();
  const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, workspaceId));
  const b = await bucketBalances(workspaceId);
  const [used] = await db
    .select({ n: sql<number>`coalesce(-sum(${s.creditLedger.delta}), 0)::int` })
    .from(s.creditLedger)
    .where(and(eq(s.creditLedger.workspaceId, workspaceId), eq(s.creditLedger.kind, "charge")));
  const recent = await recentCharges(workspaceId, 25);
  return {
    spendable: Math.max(0, b.allowance) + Math.max(0, b.purchased),
    allowanceBalance: Math.max(0, b.allowance),
    purchasedBalance: Math.max(0, b.purchased),
    lifetimeUsed: Number(used?.n ?? 0),
    monthlyAllowance: w.plan.monthlyCredits,
    resetsAt: w.creditsResetAt,
    recentCharges: recent.map((r) => ({ operation: r.operation ?? r.kind, description: r.description, spend: r.kind === "charge", credits: r.delta, bucket: r.bucket, at: r.createdAt })),
  };
}

// Spending by operation and by day, for the usage page.
export async function usage(workspaceId: string, days = 30) {
  const db = await getDb();
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db
    .select()
    .from(s.creditLedger)
    .where(and(eq(s.creditLedger.workspaceId, workspaceId), eq(s.creditLedger.kind, "charge"), gte(s.creditLedger.createdAt, since)));
  const byOp = new Map<string, { credits: number; count: number }>();
  const byDay = new Map<string, number>();
  for (const r of rows) {
    const op = r.operation ?? r.description;
    const cur = byOp.get(op) ?? { credits: 0, count: 0 };
    cur.credits += -r.delta;
    cur.count++;
    byOp.set(op, cur);
    const day = r.createdAt.toISOString().slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) - r.delta);
  }
  const series: { day: string; credits: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    series.push({ day, credits: byDay.get(day) ?? 0 });
  }
  return {
    total: rows.reduce((n, r) => n - r.delta, 0),
    byOperation: [...byOp.entries()].map(([operation, v]) => ({ operation, ...v })).sort((a, b) => b.credits - a.credits),
    series,
  };
}
