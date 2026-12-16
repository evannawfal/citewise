import crypto from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { sha256 } from "@/lib/ids";
import { appSecret } from "@/lib/secrets";

// Team password. When SITE_PASSWORD is set, a page that is not public needs
// either a signed-in session or a cookie holding a hash of the password (so
// changing the password locks out anyone who is not signed in). The API and
// MCP endpoints keep their own key auth.

export const GATE_COOKIE = "vayl_gate";

export const gateEnabled = () => !!process.env.SITE_PASSWORD;

export async function gateToken(password: string) {
  return crypto.createHmac("sha256", appSecret("gate")).update(password).digest("hex");
}

export async function validGateCookie(value: string | undefined) {
  if (!gateEnabled()) return true;
  if (!value) return false;
  const want = await gateToken(process.env.SITE_PASSWORD!);
  return value.length === want.length && crypto.timingSafeEqual(Buffer.from(value), Buffer.from(want));
}

export async function validSession(sid: string | undefined) {
  if (!sid) return false;
  const db = await getDb();
  const [row] = await db.select({ id: s.sessions.id }).from(s.sessions).where(and(eq(s.sessions.id, sha256(sid)), gt(s.sessions.expiresAt, new Date())));
  return !!row;
}

const PUBLIC_PAGES = new Set(["/", "/pricing", "/guides", "/compare", "/request-access", "/privacy", "/terms", "/signin", "/robots.txt", "/sitemap.xml"]);

// Paths reachable without the team password
export function gateExempt(pathname: string) {
  return (
    PUBLIC_PAGES.has(pathname) ||
    pathname.startsWith("/product/") ||
    pathname.startsWith("/guides/") ||
    pathname.startsWith("/compare/") ||
    pathname.startsWith("/opengraph-image") ||
    pathname === "/api/auth/google" ||
    pathname === "/api/auth/google/callback" ||
    pathname === "/gate" ||
    pathname.startsWith("/api/gate") ||
    pathname.startsWith("/api/v1/") ||
    pathname === "/api/mcp" ||
    pathname.startsWith("/api/worker/") ||
    pathname.startsWith("/api/channels/") ||
    pathname.startsWith("/api/oauth/") ||
    pathname.startsWith("/.well-known/") ||
    pathname === "/api/billing/webhook" ||
    pathname === "/api/health"
  );
}
