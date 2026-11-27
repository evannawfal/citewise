import crypto from "node:crypto";
import { appSecret } from "@/lib/secrets";

// Site-wide password gate. When SITE_PASSWORD is set, every page needs a
// cookie holding a hash of the password (so changing the password signs
// everyone out). The API and MCP endpoints keep their own key auth.

export const GATE_COOKIE = "cw_gate";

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

// Paths reachable without the site password
export function gateExempt(pathname: string) {
  return (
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
