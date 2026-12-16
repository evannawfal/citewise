import { and, asc, eq, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb, schema as s } from "@/db";
import type { Role } from "@/db/schema";
import { id, randomHex, sha256 } from "@/lib/ids";
import { DEFAULT_PLAN, TRIAL_DAYS } from "@/lib/plans";
import * as credits from "@/lib/credits";
import { SESSION_COOKIE, nextMonth } from "@/lib/auth";
import { appUrl } from "@/lib/notify";

export class TeamError extends Error {}

const RANK: Record<Role, number> = { member: 0, admin: 1, owner: 2 };
export const canManage = (role: Role) => RANK[role] >= 1;

export async function members(workspaceId: string) {
  const db = await getDb();
  return db
    .select({ userId: s.users.id, email: s.users.email, name: s.users.name, role: s.memberships.role, joinedAt: s.memberships.createdAt })
    .from(s.memberships)
    .innerJoin(s.users, eq(s.users.id, s.memberships.userId))
    .where(eq(s.memberships.workspaceId, workspaceId))
    .orderBy(asc(s.memberships.createdAt));
}

export async function myWorkspaces(userId: string) {
  const db = await getDb();
  return db
    .select({ id: s.workspaces.id, name: s.workspaces.name, role: s.memberships.role })
    .from(s.memberships)
    .innerJoin(s.workspaces, eq(s.workspaces.id, s.memberships.workspaceId))
    .where(eq(s.memberships.userId, userId))
    .orderBy(asc(s.workspaces.createdAt));
}

// One shareable link per workspace (re-creating it revokes the old one), and
// single-use email invites. Tokens are stored as hashes.
export async function createInvite(workspaceId: string, actor: { userId: string; role: Role }, opts: { role: Role; email?: string | null }) {
  if (!canManage(actor.role)) throw new TeamError("Only owners and admins can invite people.");
  if (opts.role === "owner") throw new TeamError("Invite as admin, then transfer ownership.");
  const db = await getDb();
  if (!opts.email) {
    await db.update(s.invites).set({ revokedAt: new Date() }).where(and(eq(s.invites.workspaceId, workspaceId), isNull(s.invites.email), isNull(s.invites.revokedAt)));
  }
  const token = randomHex(20);
  await db.insert(s.invites).values({ id: id("inv"), workspaceId, tokenHash: sha256(token), email: opts.email?.toLowerCase() ?? null, role: opts.role, createdBy: actor.userId, expiresAt: opts.email ? new Date(Date.now() + 14 * 86_400_000) : null });
  return appUrl(`/invite/${token}`);
}

export async function revokeInvite(workspaceId: string, inviteId: string) {
  const db = await getDb();
  await db.update(s.invites).set({ revokedAt: new Date() }).where(and(eq(s.invites.id, inviteId), eq(s.invites.workspaceId, workspaceId)));
}

export async function lookupInvite(token: string) {
  const db = await getDb();
  const [inv] = await db.select({ inv: s.invites, ws: s.workspaces }).from(s.invites).innerJoin(s.workspaces, eq(s.workspaces.id, s.invites.workspaceId)).where(eq(s.invites.tokenHash, sha256(token)));
  if (!inv || inv.inv.revokedAt || (inv.inv.expiresAt && inv.inv.expiresAt < new Date())) return null;
  if (inv.inv.email && inv.inv.uses > 0) return null;
  return inv;
}

export async function acceptInvite(token: string, user: { userId: string; email: string }) {
  const found = await lookupInvite(token);
  if (!found) throw new TeamError("This invite link has expired or was revoked. Ask for a new one.");
  if (found.inv.email && found.inv.email !== user.email.toLowerCase()) throw new TeamError(`This invite is for ${found.inv.email}. Sign in with that address.`);
  const db = await getDb();
  await db.insert(s.memberships).values({ workspaceId: found.inv.workspaceId, userId: user.userId, role: found.inv.role }).onConflictDoNothing();
  await db.update(s.invites).set({ uses: found.inv.uses + 1 }).where(eq(s.invites.id, found.inv.id));
  await switchWorkspace(found.inv.workspaceId, user.userId);
  return found.inv.workspaceId;
}

export async function setRole(workspaceId: string, actor: { userId: string; role: Role }, userId: string, role: Role) {
  if (!canManage(actor.role)) throw new TeamError("Only owners and admins can change roles.");
  if (role === "owner") throw new TeamError("Use Transfer ownership to make someone the owner.");
  const db = await getDb();
  const [target] = await db.select().from(s.memberships).where(and(eq(s.memberships.workspaceId, workspaceId), eq(s.memberships.userId, userId)));
  if (!target) throw new TeamError("Not a member of this workspace.");
  if (target.role === "owner") throw new TeamError("The owner's role changes only through a transfer.");
  await db.update(s.memberships).set({ role }).where(and(eq(s.memberships.workspaceId, workspaceId), eq(s.memberships.userId, userId)));
}

export async function removeMember(workspaceId: string, actor: { userId: string; role: Role }, userId: string) {
  const db = await getDb();
  const [target] = await db.select().from(s.memberships).where(and(eq(s.memberships.workspaceId, workspaceId), eq(s.memberships.userId, userId)));
  if (!target) return;
  if (target.role === "owner") throw new TeamError("Transfer ownership before the owner leaves.");
  if (userId !== actor.userId && !canManage(actor.role)) throw new TeamError("Only owners and admins can remove people.");
  await db.delete(s.memberships).where(and(eq(s.memberships.workspaceId, workspaceId), eq(s.memberships.userId, userId)));
  // Their keys stop working with them
  await db.update(s.apiKeys).set({ revokedAt: new Date() }).where(and(eq(s.apiKeys.workspaceId, workspaceId), eq(s.apiKeys.userId, userId), isNull(s.apiKeys.revokedAt)));
  await db.delete(s.sessions).where(and(eq(s.sessions.workspaceId, workspaceId), eq(s.sessions.userId, userId)));
}

export async function transferOwnership(workspaceId: string, actor: { userId: string; role: Role }, toUserId: string) {
  if (actor.role !== "owner") throw new TeamError("Only the owner can transfer ownership.");
  const db = await getDb();
  const [target] = await db.select().from(s.memberships).where(and(eq(s.memberships.workspaceId, workspaceId), eq(s.memberships.userId, toUserId)));
  if (!target) throw new TeamError("Not a member of this workspace.");
  await db.transaction(async (tx) => {
    await tx.update(s.memberships).set({ role: "admin" }).where(and(eq(s.memberships.workspaceId, workspaceId), eq(s.memberships.userId, actor.userId)));
    await tx.update(s.memberships).set({ role: "owner" }).where(and(eq(s.memberships.workspaceId, workspaceId), eq(s.memberships.userId, toUserId)));
  });
}

export async function createWorkspace(userId: string, name: string) {
  const db = await getDb();
  const wid = id("ws");
  await db.insert(s.workspaces).values({ id: wid, name, plan: DEFAULT_PLAN, trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 86_400_000), creditsResetAt: nextMonth() });
  await db.insert(s.memberships).values({ workspaceId: wid, userId, role: "owner" });
  await credits.grant(wid, DEFAULT_PLAN.monthlyCredits, "Monthly plan credits");
  await switchWorkspace(wid, userId);
  return wid;
}

export async function renameWorkspace(workspaceId: string, role: Role, name: string) {
  if (!canManage(role)) throw new TeamError("Only owners and admins can rename the workspace.");
  const db = await getDb();
  await db.update(s.workspaces).set({ name: name.slice(0, 80) }).where(eq(s.workspaces.id, workspaceId));
}

// The session remembers one workspace at a time; switching rewrites it.
export async function switchWorkspace(workspaceId: string, userId: string) {
  const db = await getDb();
  const [m] = await db.select().from(s.memberships).where(and(eq(s.memberships.workspaceId, workspaceId), eq(s.memberships.userId, userId)));
  if (!m) throw new TeamError("Not a member of that workspace.");
  const jar = await cookies();
  const sid = jar.get(SESSION_COOKIE)?.value;
  if (sid) await db.update(s.sessions).set({ workspaceId }).where(eq(s.sessions.id, sha256(sid)));
}
