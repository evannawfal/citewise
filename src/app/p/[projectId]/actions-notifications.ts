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
