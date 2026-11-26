import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { appUrl } from "@/lib/notify";

// Google connections for sending email from Gmail and reading Search
// Console. They use the same OAuth client as Google sign-in, ask for offline
// access and keep the refresh token; access tokens are refreshed on demand.

export const googleConnectConfigured = () => !!(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);

export const SCOPES = {
  gmail: ["openid", "email", "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly"],
  search_console: ["openid", "email", "https://www.googleapis.com/auth/webmasters.readonly"],
} as const;

export type Purpose = keyof typeof SCOPES;
type State = { purpose: Purpose; workspaceId: string; userId: string; returnTo: string; projectId?: string; exp: number };

const secret = () => process.env.SESSION_SECRET ?? process.env.AUTH_GOOGLE_SECRET ?? "citewise";
const redirectUri = () => appUrl("/api/google/callback");

export function signState(st: Omit<State, "exp">) {
  const body = Buffer.from(JSON.stringify({ ...st, exp: Date.now() + 10 * 60_000 })).toString("base64url");
  const mac = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function readState(raw: string): State | null {
  const [body, mac] = raw.split(".");
  if (!body || !mac) return null;
  const want = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  if (want.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(mac))) return null;
  const st = JSON.parse(Buffer.from(body, "base64url").toString()) as State;
  return st.exp > Date.now() ? st : null;
}

export function authUrl(st: Omit<State, "exp">) {
  const q = new URLSearchParams({
    client_id: process.env.AUTH_GOOGLE_ID!,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES[st.purpose].join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: signState(st),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export async function exchangeCode(code: string) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: process.env.AUTH_GOOGLE_ID!, client_secret: process.env.AUTH_GOOGLE_SECRET!, redirect_uri: redirectUri(), grant_type: "authorization_code" }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed: ${res.status}`);
  const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number; scope: string; id_token?: string };
  const email = t.id_token ? (JSON.parse(Buffer.from(t.id_token.split(".")[1], "base64url").toString()) as { email?: string }).email : undefined;
  return { ...t, email };
}

export async function saveConnection(st: State, tokens: Awaited<ReturnType<typeof exchangeCode>>) {
  if (!tokens.refresh_token) throw new Error("Google did not return a refresh token. Remove Citewise from your Google account's third-party access and connect again.");
  const db = await getDb();
  const cid = id("goo");
  await db.insert(s.googleConnections).values({
    id: cid,
    workspaceId: st.workspaceId,
    userId: st.userId,
    purpose: st.purpose,
    email: tokens.email ?? "unknown",
    scopes: tokens.scope,
    refreshToken: tokens.refresh_token,
    accessToken: tokens.access_token,
    accessExpiresAt: new Date(Date.now() + (tokens.expires_in - 60) * 1000),
  });
  return cid;
}

export async function accessToken(connectionId: string) {
  const db = await getDb();
  const [c] = await db.select().from(s.googleConnections).where(eq(s.googleConnections.id, connectionId));
  if (!c) throw new Error("Google connection not found");
  if (c.accessToken && c.accessExpiresAt && c.accessExpiresAt > new Date()) return c.accessToken;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ refresh_token: c.refreshToken, client_id: process.env.AUTH_GOOGLE_ID!, client_secret: process.env.AUTH_GOOGLE_SECRET!, grant_type: "refresh_token" }),
  });
  if (!res.ok) {
    const msg = `Google refused the stored access (${res.status}). Connect ${c.email} again.`;
    await db.update(s.googleConnections).set({ status: res.status === 400 ? "revoked" : "error", statusMessage: msg }).where(eq(s.googleConnections.id, c.id));
    throw new Error(msg);
  }
  const t = (await res.json()) as { access_token: string; expires_in: number };
  await db.update(s.googleConnections).set({ accessToken: t.access_token, accessExpiresAt: new Date(Date.now() + (t.expires_in - 60) * 1000), status: "ok", statusMessage: null }).where(eq(s.googleConnections.id, c.id));
  return t.access_token;
}

export async function gapi<T>(connectionId: string, url: string, init: RequestInit = {}): Promise<T> {
  const token = await accessToken(connectionId);
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Google API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}
