"use server";

import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { SocialPlatform } from "@/db/schema";
import { str, list, guard } from "@/lib/action-helpers";

// --- Social ------------------------------------------------------------------------
export async function monitorCreate(pid: string, fd: FormData) {
  return guard(pid, "/social", async () => {
    const { createMonitor } = await import("@/lib/social");
    const { enqueue } = await import("@/lib/jobs/queue");
    const mid = await createMonitor(pid, { name: str(fd, "name") || "Monitor", terms: list(str(fd, "terms")), excludeTerms: list(str(fd, "exclude")), platforms: fd.getAll("platforms").map(String) as SocialPlatform[] });
    await enqueue("social", { monitorId: mid }, { maxAttempts: 1 });
  }, "Monitor added. The first check runs now.");
}

export async function monitorRun(pid: string, mid: string) {
  return guard(pid, "/social", async () => {
    const { runMonitor } = await import("@/lib/social");
    const db = await getDb();
    const [m] = await db.select().from(s.socialMonitors).where(and(eq(s.socialMonitors.id, mid), eq(s.socialMonitors.projectId, pid)));
    if (!m) throw new Error("No such monitor.");
    return runMonitor(m.id);
  }, (r) => `${r.added} new posts${r.errors?.length ? `. ${r.errors.join("; ")}` : ""}.`);
}

export async function monitorToggle(pid: string, mid: string) {
  return guard(pid, "/social", async () => {
    const db = await getDb();
    const [m] = await db.select().from(s.socialMonitors).where(and(eq(s.socialMonitors.id, mid), eq(s.socialMonitors.projectId, pid)));
    if (m) await db.update(s.socialMonitors).set({ status: m.status === "active" ? "paused" : "active" }).where(eq(s.socialMonitors.id, m.id));
  });
}

async function ownPost(pid: string, postId: string) {
  const db = await getDb();
  const [p] = await db.select().from(s.socialPosts).where(and(eq(s.socialPosts.id, postId), eq(s.socialPosts.projectId, pid)));
  if (!p) throw new Error("No such post.");
}

export async function postReply(pid: string, postId: string) {
  return guard(pid, `/social?post=${postId}`, async () => {
    await ownPost(pid, postId);
    await (await import("@/lib/social")).draftReply(postId);
  }, "Reply drafted.");
}

export async function postStatus(pid: string, postId: string, status: "new" | "replied" | "ignored") {
  return guard(pid, "/social", async () => {
    await ownPost(pid, postId);
    const db = await getDb();
    await db.update(s.socialPosts).set({ status }).where(eq(s.socialPosts.id, postId));
  });
}

export async function postToPlan(pid: string, postId: string) {
  return guard(pid, (aid: string) => `/plan/${aid}`, async () => {
    await ownPost(pid, postId);
    return (await import("@/lib/social")).addPostToPlan(postId);
  }, "Added to the plan.");
}
