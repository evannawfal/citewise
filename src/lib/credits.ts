import { desc, eq, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";

export class InsufficientCreditsError extends Error {
  constructor(public needed: number, public balance: number) {
    super(`This needs ${needed} credits and the workspace has ${balance}.`);
  }
}

export async function balance(workspaceId: string): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${s.creditLedger.delta}), 0)::int` })
    .from(s.creditLedger)
    .where(eq(s.creditLedger.workspaceId, workspaceId));
  return Number(row?.total ?? 0);
}

export async function grant(workspaceId: string, amount: number, description: string, kind: "allowance" | "topup" = "allowance") {
  const db = await getDb();
  await db.insert(s.creditLedger).values({ id: id("crd"), workspaceId, delta: amount, kind, description });
}

// Charge only once the work has succeeded; callers check first with ensure().
export async function ensure(workspaceId: string, amount: number) {
  const b = await balance(workspaceId);
  if (b < amount) throw new InsufficientCreditsError(amount, b);
}

export async function charge(workspaceId: string, amount: number, description: string, refId?: string) {
  if (amount <= 0) return;
  const db = await getDb();
  await db.insert(s.creditLedger).values({ id: id("crd"), workspaceId, delta: -amount, kind: "charge", description, refId });
}

export async function recentCharges(workspaceId: string, limit = 25) {
  const db = await getDb();
  return db.select().from(s.creditLedger).where(eq(s.creditLedger.workspaceId, workspaceId)).orderBy(desc(s.creditLedger.createdAt)).limit(limit);
}
