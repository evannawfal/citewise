import { NextResponse } from "next/server";
import { randomHex } from "@/lib/ids";

// Token buckets per key: reads 10/s (burst 30), writes 2/s (burst 10).
const buckets = new Map<string, { tokens: number; at: number }>();

export function rateLimit(key: string, write: boolean) {
  const rate = write ? 2 : 10;
  const burst = write ? 10 : 30;
  const k = `${key}:${write ? "w" : "r"}`;
  const now = Date.now();
  const b = buckets.get(k) ?? { tokens: burst, at: now };
  b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 1000) * rate);
  b.at = now;
  const ok = b.tokens >= 1;
  if (ok) b.tokens -= 1;
  buckets.set(k, b);
  return { ok, limit: burst, remaining: Math.floor(b.tokens), reset: Math.ceil((burst - b.tokens) / rate), retryAfter: ok ? 0 : Math.ceil((1 - b.tokens) / rate) };
}

// Same Idempotency-Key and same request within 24 h replays the first
// success. Kept in memory: replay is best effort across restarts.
const idem = new Map<string, { at: number; fingerprint: string; status: number; body: unknown; inFlight: boolean }>();

export function idemGet(key: string) {
  const v = idem.get(key);
  if (v && Date.now() - v.at > 86_400_000) {
    idem.delete(key);
    return null;
  }
  return v ?? null;
}
export function idemStart(key: string, fingerprint: string) {
  idem.set(key, { at: Date.now(), fingerprint, status: 0, body: null, inFlight: true });
}
export function idemFinish(key: string, status: number, body: unknown) {
  const v = idem.get(key);
  if (!v) return;
  if (status >= 200 && status < 300) idem.set(key, { ...v, status, body, inFlight: false });
  else idem.delete(key);
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}, requestId = `req_${randomHex(8)}`) {
  return NextResponse.json(body, { status, headers: { "x-request-id": requestId, ...headers } });
}

const RESOLVE: Record<string, string> = { insufficient_credits: "/w/billing#credits", plan_inactive: "/w/billing#plan" };

export function apiError(status: number, code: string, error: string, requestId: string, details?: unknown, headers: Record<string, string> = {}) {
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  return json({ error, code, requestId, docs: `${base}/docs/api#errors`, ...(RESOLVE[code] ? { resolveUrl: base + RESOLVE[code] } : {}), ...(details ? { details } : {}) }, status, headers, requestId);
}
