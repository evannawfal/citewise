// Site-wide password gate. When SITE_PASSWORD is set, every page needs a
// cookie holding a hash of the password (so changing the password signs
// everyone out). The API and MCP endpoints keep their own key auth.

export const GATE_COOKIE = "cw_gate";

export const gateEnabled = () => !!process.env.SITE_PASSWORD;

export async function gateToken(password: string) {
  const secret = process.env.SESSION_SECRET ?? "citewise-gate";
  const data = new TextEncoder().encode(`${secret}:${password}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function validGateCookie(value: string | undefined) {
  if (!gateEnabled()) return true;
  if (!value) return false;
  return value === (await gateToken(process.env.SITE_PASSWORD!));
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
