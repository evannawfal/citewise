"use server";

import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Channel, NotificationCategory } from "@/db/schema";
import { str, guard } from "@/lib/action-helpers";

// --- Notifications and messaging ---------------------------------------------
export async function saveRule(pid: string, category: NotificationCategory, fd: FormData) {
  return guard(pid, "/notifications", async ({ session }) => {
    const { updateRule } = await import("@/lib/notify");
    const qs = str(fd, "quietStart");
    const qe = str(fd, "quietEnd");
    await updateRule(session.workspaceId, session.userId, category, {
      channels: fd.getAll("channels").map(String) as Channel[],
      isActive: fd.get("isActive") === "on",
      batchingEnabled: fd.get("batching") === "on",
      batchWindowMinutes: Math.max(5, Number(str(fd, "window")) || 60),
      quietHoursStart: qs || null,
      quietHoursEnd: qe || null,
      quietHoursTimezone: str(fd, "tz") || "UTC",
    });
  }, "Saved.");
}

export async function linkChannel(pid: string, channel: "email" | "slack" | "discord" | "telegram" | "whatsapp") {
  return guard(pid, (code: string) => `/notifications?link=${channel}&code=${code}`, async ({ session }) => (await import("@/lib/channels")).startLink(session.workspaceId, session.userId, channel));
}

export async function unlinkChannel(pid: string, connectionId: string) {
  return guard(pid, "/notifications", async ({ session }) => (await import("@/lib/channels")).unlink(session.workspaceId, session.userId, connectionId), "Disconnected.");
}

export async function markAllRead(pid: string) {
  return guard(pid, "/notifications", async ({ session }) => {
    const db = await getDb();
    await db.update(s.notifications).set({ readAt: new Date() }).where(and(eq(s.notifications.workspaceId, session.workspaceId)));
  });
}

// The weekly summary is the existing weekly digest recipe, switched on for the
// project, plus email on this person's Insights rule so it lands in an inbox.
export async function weeklySummary(pid: string, on: boolean) {
  return guard(pid, "/notifications", async ({ session }) => {
    const wf = await import("@/lib/workflows");
    const db = await getDb();
    const [existing] = await db.select().from(s.workflows).where(and(eq(s.workflows.projectId, pid), eq(s.workflows.recipe, "weekly_digest")));
    if (!on) {
      if (existing) await wf.updateWorkflow(existing.id, { status: "paused" });
      return;
    }
    if (existing) await wf.updateWorkflow(existing.id, { status: "active" });
    else {
      const r = wf.RECIPES.find((x) => x.id === "weekly_digest");
      if (!r) throw new Error("The weekly summary is not available.");
      await wf.createWorkflow(pid, { name: r.name, description: r.description, recipe: r.id, steps: r.steps(), schedule: r.schedule, approvalMode: r.approvalMode, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    }
    const { rulesFor, updateRule } = await import("@/lib/notify");
    const rule = (await rulesFor(session.workspaceId, session.userId)).find((r) => r.category === "insight");
    const channels = [...new Set([...(rule?.channels ?? []), "email" as Channel])];
    await updateRule(session.workspaceId, session.userId, "insight", { channels, isActive: true });
  }, on ? "Weekly summary is on." : "Weekly summary is off.");
}
