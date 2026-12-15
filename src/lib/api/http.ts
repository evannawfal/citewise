import { NextResponse } from "next/server";
import { eq, lt, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { randomHex } from "@/lib/ids";

// Fixed windows of 10 seconds per key: 100 reads and 20 writes. Counters
// live in Postgres, so the limit holds across every server instance; if the
// database is unreachable the request is let through.
const WINDOW_S = 10;
const LIMITS = { read: 100, write: 20, public: 10 };

export async function rateLimit(key: string, kind: boolean | keyof typeof LIMITS, windowS = WINDOW_S) {
  const k = kind === true ? "write" : kind === false ? "read" : kind;
  const limit = LIMITS[k];
  const now = Math.floor(Date.now() / 1000);
  const win = now - (now % windowS);
  const reset = win + windowS - now;
  try {
    const db = await getDb();
    const [row] = await db
      .insert(s.rateLimits)
      .values({ key: `${key}:${k}`, windowStart: win, count: 1 })
      .onConflictDoUpdate({ target: s.rateLimits.key, set: { count: sql`case when ${s.rateLimits.windowStart} = ${win} then ${s.rateLimits.count} + 1 else 1 end`, windowStart: win } })
      .returning({ count: s.rateLimits.count });
    const used = row?.count ?? 1;
    return { ok: used <= limit, limit, remaining: Math.max(0, limit - used), reset, retryAfter: used <= limit ? 0 : reset };
  } catch (e) {
    console.warn("[ratelimit] not checked:", (e as Error).message);
    return { ok: true, limit, remaining: limit, reset, retryAfter: 0 };
  }
}

// The client address as Vercel reports it.
export function clientIp(headers: Headers) {
  return headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anon";
}

// Same Idempotency-Key and same request within 24 h replays the first
// success. Stored in Postgres so a retry landing on another instance sees it.
type IdemRow = { fingerprint: string; status: number; body: unknown; inFlight: boolean };

export async function idemGet(key: string): Promise<IdemRow | null> {
  const db = await getDb();
  const [v] = await db.select().from(s.idempotencyKeys).where(eq(s.idempotencyKeys.key, key));
  if (!v) return null;
  if (Date.now() - v.createdAt.getTime() > 86_400_000) {
    await db.delete(s.idempotencyKeys).where(eq(s.idempotencyKeys.key, key));
    return null;
  }
  return v;
}

// False when another request already holds the key.
export async function idemStart(key: string, fingerprint: string) {
  const db = await getDb();
  const got = await db.insert(s.idempotencyKeys).values({ key, fingerprint }).onConflictDoNothing().returning({ key: s.idempotencyKeys.key });
  return got.length > 0;
}

export async function idemFinish(key: string, status: number, body: unknown) {
  const db = await getDb();
  if (status >= 200 && status < 300) await db.update(s.idempotencyKeys).set({ status, body: body ?? null, inFlight: false }).where(eq(s.idempotencyKeys.key, key));
  else await db.delete(s.idempotencyKeys).where(eq(s.idempotencyKeys.key, key));
}

export async function purgeLimits() {
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);
  await db.delete(s.rateLimits).where(lt(s.rateLimits.windowStart, now - 7200));
  await db.delete(s.idempotencyKeys).where(lt(s.idempotencyKeys.createdAt, new Date(Date.now() - 86_400_000)));
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}, requestId = `req_${randomHex(8)}`) {
  return NextResponse.json(body, { status, headers: { "x-request-id": requestId, ...headers } });
}

const RESOLVE: Record<string, string> = { insufficient_credits: "/w/billing#credits", plan_inactive: "/w/billing#plan" };

export function apiError(status: number, code: string, error: string, requestId: string, details?: unknown, headers: Record<string, string> = {}) {
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  return json({ error, code, requestId, docs: `${base}/api/v1/openapi.json`, ...(RESOLVE[code] ? { resolveUrl: base + RESOLVE[code] } : {}), ...(details ? { details } : {}) }, status, headers, requestId);
}
