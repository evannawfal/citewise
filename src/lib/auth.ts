import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id, randomHex, sha256 } from "@/lib/ids";
import { DEFAULT_PLAN, TRIAL_DAYS } from "@/lib/plans";
import * as credits from "@/lib/credits";

export const SESSION_COOKIE = "vayl_session";
const SESSION_DAYS = 30;

export const googleConfigured = () => !!(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);
// Email sign-in takes an address on trust, with no proof the visitor owns it.
// In production that is only safe behind the site password, where everyone
// who can reach the form is already a trusted teammate.
export const emailSignInAllowed = () => process.env.NODE_ENV !== "production" || (process.env.ALLOW_EMAIL_SIGNIN === "1" && !!process.env.SITE_PASSWORD);

export async function findOrCreateUser(email: string, name?: string | null) {
  const db = await getDb();
  const e = email.trim().toLowerCase();
  const [u] = await db.select().from(s.users).where(eq(s.users.email, e));
  if (u) return u;
  const user = { id: id("usr"), email: e, name: name ?? e.split("@")[0] };
  await db.insert(s.users).values(user);
  return { ...user, createdAt: new Date() };
}

export async function ensureWorkspace(userId: string, name: string, opts: { team?: boolean } = {}) {
  const db = await getDb();
  const [m] = await db.select().from(s.memberships).where(eq(s.memberships.userId, userId)).limit(1);
  if (m) return m.workspaceId;
  // Team mode: the team shares the first workspace, so everyone on it sees
  // the same projects. Only for callers that know the person is on the team:
  // an approved outsider must never land here.
  if (opts.team && process.env.TEAM_WORKSPACE === "1") {
    const [first] = await db.select().from(s.workspaces).orderBy(s.workspaces.createdAt).limit(1);
    if (first) {
      await db.insert(s.memberships).values({ workspaceId: first.id, userId, role: "admin" }).onConflictDoNothing();
      return first.id;
    }
  }
  const wid = id("ws");
  await db.insert(s.workspaces).values({ id: wid, name, plan: DEFAULT_PLAN, trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 86_400_000), creditsResetAt: nextMonth() });
  await db.insert(s.memberships).values({ workspaceId: wid, userId, role: "owner" });
  await credits.grant(wid, DEFAULT_PLAN.monthlyCredits, "Monthly plan credits");
  return wid;
}

export async function createSession(userId: string, opts: { team?: boolean } = {}) {
  const db = await getDb();
  const workspaceId = await ensureWorkspace(userId, "My workspace", opts);
  const sid = randomHex(32);
  await db.insert(s.sessions).values({ id: sha256(sid), userId, workspaceId, expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000) });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, sid, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_DAYS * 86_400 });
}

export async function destroySession() {
  const jar = await cookies();
  const sid = jar.get(SESSION_COOKIE)?.value;
  if (sid) {
    const db = await getDb();
    await db.delete(s.sessions).where(eq(s.sessions.id, sha256(sid)));
  }
  jar.delete(SESSION_COOKIE);
}

export type Session = { userId: string; email: string; name: string | null; workspaceId: string; role: "owner" | "admin" | "member" };

export async function getSession(): Promise<Session | null> {
  const jar = await cookies();
  const sid = jar.get(SESSION_COOKIE)?.value;
  if (!sid) return null;
  const db = await getDb();
  const [row] = await db
    .select({ userId: s.users.id, email: s.users.email, name: s.users.name, workspaceId: s.sessions.workspaceId, role: s.memberships.role })
    .from(s.sessions)
    .innerJoin(s.users, eq(s.users.id, s.sessions.userId))
    .innerJoin(s.memberships, and(eq(s.memberships.userId, s.sessions.userId), eq(s.memberships.workspaceId, s.sessions.workspaceId)))
    .where(and(eq(s.sessions.id, sha256(sid)), gt(s.sessions.expiresAt, new Date())));
  return row ?? null;
}

export async function requireSession(): Promise<Session> {
  const sess = await getSession();
  if (!sess) redirect("/signin");
  return sess;
}

// Every project read goes through here: a project from another workspace is
// "not found", never "forbidden", so ids reveal nothing (NF02).
export async function requireProject(projectId: string) {
  const sess = await requireSession();
  const db = await getDb();
  const [project] = await db
    .select()
    .from(s.projects)
    .where(and(eq(s.projects.id, projectId), eq(s.projects.workspaceId, sess.workspaceId), isNull(s.projects.archivedAt)));
  if (!project) notFound();
  return { session: sess, project };
}

export async function workspaceProjects(workspaceId: string) {
  const db = await getDb();
  return db.select().from(s.projects).where(and(eq(s.projects.workspaceId, workspaceId), isNull(s.projects.archivedAt))).orderBy(desc(s.projects.createdAt));
}

// API keys: sk_ followed by 64 hex characters; only a hash is stored.
export async function issueApiKey(workspaceId: string, userId: string, name: string, kind: "key" | "oauth" | "agent_connect" = "key", expiresAt: Date | null = null) {
  return (await issueApiKeyWithId(workspaceId, userId, name, kind, expiresAt)).secret;
}

export async function issueApiKeyWithId(workspaceId: string, userId: string, name: string, kind: "key" | "oauth" | "agent_connect" = "key", expiresAt: Date | null = null) {
  const db = await getDb();
  const secret = `sk_${randomHex(32)}`;
  const keyId = id("key");
  await db.insert(s.apiKeys).values({ id: keyId, workspaceId, userId, name, prefix: secret.slice(0, 10), hash: sha256(secret), kind, expiresAt });
  return { secret, keyId };
}

export async function authenticateApiKey(header: string | null) {
  const m = /^Bearer\s+(sk_[a-f0-9]{64})$/.exec(header ?? "");
  if (!m) return null;
  const db = await getDb();
  const [row] = await db
    .select({ key: s.apiKeys, role: s.memberships.role })
    .from(s.apiKeys)
    .innerJoin(s.memberships, and(eq(s.memberships.userId, s.apiKeys.userId), eq(s.memberships.workspaceId, s.apiKeys.workspaceId)))
    .where(and(eq(s.apiKeys.hash, sha256(m[1])), isNull(s.apiKeys.revokedAt)));
  if (!row) return null;
  if (row.key.expiresAt && row.key.expiresAt < new Date()) return null;
  await db.update(s.apiKeys).set({ lastUsedAt: new Date() }).where(eq(s.apiKeys.id, row.key.id));
  return { workspaceId: row.key.workspaceId, userId: row.key.userId, keyId: row.key.id, role: row.role };
}

export function nextMonth(from = new Date()) {
  const d = new Date(from);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}
