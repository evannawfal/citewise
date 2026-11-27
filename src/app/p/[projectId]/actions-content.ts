"use server";

import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { str, guard } from "@/lib/action-helpers";

// --- Content delivery and opportunities -------------------------------------------
export async function planNow(pid: string, fd: FormData) {
  return guard(pid, "/content", async () => (await import("@/lib/content/opportunities")).planBatch(pid, Number(str(fd, "count")) || 3), (r) => (r.started.length ? `Drafting ${r.started.length} page${r.started.length === 1 ? "" : "s"}.` : r.reason ?? "Nothing to draft."));
}

export async function destinationAdd(pid: string, fd: FormData) {
  return guard(pid, "/integrations", async () => {
    const d = await import("@/lib/content/delivery");
    const did = await d.createDestination(pid, "webflow");
    await d.configureWebflow(pid, did, { token: str(fd, "token"), collectionId: str(fd, "collectionId"), publicRoutePattern: str(fd, "publicRoutePattern") || undefined });
  }, "Webflow connected.");
}

export async function destinationPolicy(pid: string, did: string, fd: FormData) {
  return guard(pid, "/integrations", async () => (await import("@/lib/content/delivery")).setPolicy(pid, did, { autoPublish: fd.get("autoPublish") === "on", cadence: (str(fd, "cadence") || "weekly") as "weekly" }), "Publishing policy saved.");
}

export async function destinationRemove(pid: string, did: string) {
  return guard(pid, "/integrations", async () => (await import("@/lib/content/delivery")).removeDestination(pid, did), "Destination removed.");
}

export async function contentPublish(pid: string, cid: string, fd: FormData) {
  return guard(pid, `/content/${cid}`, async () => {
    const when = str(fd, "publishAt");
    return (await import("@/lib/content/delivery")).publish(pid, cid, str(fd, "destinationId"), when ? { at: new Date(when) } : { now: true });
  }, (r) => (r ? "Scheduled. A pull request opens at that time." : "Done."));
}

export async function contentCancel(pid: string, cid: string, did: string) {
  return guard(pid, `/content/${cid}`, async () => (await import("@/lib/content/delivery")).cancel(pid, cid, did, true), "Publishing cancelled.");
}

export async function contentMarkPublished(pid: string, cid: string, fd: FormData) {
  return guard(pid, `/content/${cid}`, async () => (await import("@/lib/content/delivery")).markPublished(pid, cid, str(fd, "url")), "Marked live. The action will be checked.");
}

export async function contentRestore(pid: string, cid: string) {
  return guard(pid, `/content/${cid}`, async () => (await import("@/lib/content/opportunities")).restoreContent(pid, cid), "Restored.");
}

export async function slideshowCreate(pid: string, fd: FormData) {
  return guard(pid, (sid: string) => `/content/slideshows?show=${sid}`, async () => (await import("@/lib/content/slideshow")).createSlideshow(pid, str(fd, "topic"), (str(fd, "style") || "light") as "light"));
}

export async function sendActionToAgent(pid: string, actionId: string) {
  return guard(pid, (r: { tid: string }) => `/chat/${r.tid}`, async ({ session }) => {
    const db = await getDb();
    const [a] = await db.select().from(s.actions).where(and(eq(s.actions.id, actionId), eq(s.actions.projectId, pid)));
    if (!a) throw new Error("No such action.");
    const { createThread, sendMessage } = await import("@/lib/chat/agent");
    const tid = await createThread({ workspaceId: session.workspaceId, userId: session.userId, projectId: pid, source: "action", actionId: a.id, title: a.title });
    await sendMessage(tid, `Do this plan item end to end, then report it done with complete_action.\n\nAction ${a.id}: ${a.title}\nWhy: ${a.why}\n${a.details.map((d) => `- ${d}`).join("\n")}\n\nRead it with get_action first. Ask me before spending more than 65 credits or sending anything.`);
    return { tid };
  });
}
