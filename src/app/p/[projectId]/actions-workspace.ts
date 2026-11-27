"use server";

import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Role } from "@/db/schema";
import { requireProject } from "@/lib/auth";
import { projectPath, str, done, guard } from "@/lib/action-helpers";

// --- Team ----------------------------------------------------------------------
export async function teamInvite(pid: string, fd: FormData) {
  return guard(pid, (r: string) => `/team?invite=${encodeURIComponent(r)}`, async ({ session }) => (await import("@/lib/team")).createInvite(session.workspaceId, session, { role: (str(fd, "role") || "member") as Role, email: str(fd, "email") || null }));
}

export async function teamRevokeInvite(pid: string, inviteId: string) {
  return guard(pid, "/team", async ({ session }) => (await import("@/lib/team")).revokeInvite(session.workspaceId, inviteId), "Invite revoked.");
}

export async function teamSetRole(pid: string, userId: string, fd: FormData) {
  return guard(pid, "/team", async ({ session }) => (await import("@/lib/team")).setRole(session.workspaceId, session, userId, str(fd, "role") as Role), "Role changed.");
}

export async function teamRemove(pid: string, userId: string) {
  return guard(pid, "/team", async ({ session }) => (await import("@/lib/team")).removeMember(session.workspaceId, session, userId), "Removed from the workspace.");
}

export async function teamLeave(pid: string) {
  const { session } = await requireProject(pid);
  const t = await import("@/lib/team");
  try {
    await t.removeMember(session.workspaceId, session, session.userId);
  } catch (e) {
    done(pid, "/team", (e as Error).message, "error");
  }
  const others = (await t.myWorkspaces(session.userId)).filter((w) => w.id !== session.workspaceId);
  if (others[0]) await t.switchWorkspace(others[0].id, session.userId);
  redirect("/");
}

export async function teamTransfer(pid: string, fd: FormData) {
  return guard(pid, "/team", async ({ session }) => (await import("@/lib/team")).transferOwnership(session.workspaceId, session, str(fd, "userId")), "Ownership transferred.");
}

export async function teamRename(pid: string, fd: FormData) {
  return guard(pid, "/team", async ({ session }) => (await import("@/lib/team")).renameWorkspace(session.workspaceId, session.role, str(fd, "name")), "Workspace renamed.");
}

export async function workspaceSwitch(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  await (await import("@/lib/team")).switchWorkspace(str(fd, "workspaceId"), session.userId);
  redirect("/");
}

export async function workspaceCreate(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  await (await import("@/lib/team")).createWorkspace(session.userId, str(fd, "name") || "New workspace");
  redirect("/onboarding");
}

// --- Billing -------------------------------------------------------------------
export async function billingCheckout(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  if (session.role !== "owner") done(pid, "/billing", "Only the workspace owner can change the plan.", "error");
  const b = await import("@/lib/billing");
  const plan = { promptCap: Math.min(1000, Math.max(50, Math.round(Number(str(fd, "promptCap")) / 50) * 50)), cadence: str(fd, "cadence") as "weekly", platforms: ["chatgpt", "gemini", "google_ai_overview", "google_ai_mode", "perplexity", "copilot"] as never, monthlyCredits: Number(str(fd, "credits")), claudeAddon: fd.get("claude") === "on" };
  let url: string;
  try {
    url = await b.startCheckout(session.workspaceId, session.email, plan, projectPath(pid, "/billing"));
  } catch (e) {
    done(pid, "/billing", (e as Error).message, "error");
  }
  redirect(url!);
}

export async function billingTopup(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  const b = await import("@/lib/billing");
  let url: string;
  try {
    url = await b.startTopup(session.workspaceId, session.email, Number(str(fd, "pack")), projectPath(pid, "/billing"));
  } catch (e) {
    done(pid, "/billing", (e as Error).message, "error");
  }
  redirect(url!);
}

export async function billingPortal(pid: string) {
  const { session } = await requireProject(pid);
  let url: string;
  try {
    url = await (await import("@/lib/billing")).portalUrl(session.workspaceId, projectPath(pid, "/billing"));
  } catch (e) {
    done(pid, "/billing", (e as Error).message, "error");
  }
  redirect(url!);
}

// --- Developer ---------------------------------------------------------------------
export async function revokeKey(pid: string, keyId: string) {
  return guard(pid, "/developer", async ({ session }) => {
    const db = await getDb();
    await db.update(s.apiKeys).set({ revokedAt: new Date() }).where(and(eq(s.apiKeys.id, keyId), eq(s.apiKeys.workspaceId, session.workspaceId)));
  }, "Revoked.");
}

export async function createKey(pid: string, fd: FormData) {
  return guard(pid, (k: string) => `/developer?newKey=${encodeURIComponent(k)}`, async ({ session }) => (await import("@/lib/auth")).issueApiKey(session.workspaceId, session.userId, str(fd, "name") || "API key"));
}
