import crypto from "node:crypto";
import { and, asc, eq, inArray, isNull, lte } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Channel, NotificationCategory } from "@/db/schema";
import { id } from "@/lib/ids";
import { enqueue } from "@/lib/jobs/queue";

export type NotifyInput = {
  workspaceId: string;
  projectId?: string | null;
  category: NotificationCategory;
  eventType: string; // e.g. geo.plan.ready
  title: string;
  message: string;
  href?: string;
  data?: Record<string, unknown>;
};

export const CATEGORIES: { id: NotificationCategory; label: string; hint: string }[] = [
  { id: "action_required", label: "Needs you", hint: "A plan is ready, a draft or pull request waits for review, a workflow waits for approval" },
  { id: "error", label: "Errors", hint: "A scan, research run, delivery or payment failed" },
  { id: "completion", label: "Finished work", hint: "A scan, draft, campaign or workflow run finished" },
  { id: "insight", label: "Insights", hint: "Visibility moved, a new competitor appeared, a thread mentions you" },
  { id: "status_update", label: "Status updates", hint: "Progress on long jobs" },
];

const DEFAULT_CHANNELS: Record<NotificationCategory, Channel[]> = {
  action_required: ["chat", "email"],
  error: ["chat", "email"],
  completion: ["chat"],
  insight: ["chat"],
  status_update: ["chat"],
};

// One rule per member and category, created on first read.
export async function rulesFor(workspaceId: string, userId: string) {
  const db = await getDb();
  const existing = await db.select().from(s.notificationRules).where(and(eq(s.notificationRules.workspaceId, workspaceId), eq(s.notificationRules.userId, userId)));
  const missing = CATEGORIES.filter((c) => !existing.some((r) => r.category === c.id));
  if (missing.length) {
    await db
      .insert(s.notificationRules)
      .values(missing.map((c) => ({ id: id("nrl"), workspaceId, userId, category: c.id, channels: DEFAULT_CHANNELS[c.id], batchingEnabled: c.id === "insight" || c.id === "status_update" })))
      .onConflictDoNothing();
    return db.select().from(s.notificationRules).where(and(eq(s.notificationRules.workspaceId, workspaceId), eq(s.notificationRules.userId, userId)));
  }
  return existing;
}

export async function updateRule(workspaceId: string, userId: string, category: NotificationCategory, patch: Partial<Pick<typeof s.notificationRules.$inferInsert, "channels" | "isActive" | "batchingEnabled" | "batchWindowMinutes" | "quietHoursStart" | "quietHoursEnd" | "quietHoursTimezone">>) {
  await rulesFor(workspaceId, userId);
  const db = await getDb();
  await db.update(s.notificationRules).set(patch).where(and(eq(s.notificationRules.workspaceId, workspaceId), eq(s.notificationRules.userId, userId), eq(s.notificationRules.category, category)));
}

// Minutes since midnight in a timezone.
function localMinutes(at: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(at);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h % 24) * 60 + (m || 0);
};

// When a message may go out: after the batching window, and never inside
// quiet hours (it waits until they end). Urgent categories skip batching.
export function deliveryTime(now: Date, rule: { batchingEnabled: boolean; batchWindowMinutes: number; quietHoursStart: string | null; quietHoursEnd: string | null; quietHoursTimezone: string }, category: NotificationCategory) {
  let at = new Date(now);
  if (rule.batchingEnabled && category !== "error") at = new Date(at.getTime() + rule.batchWindowMinutes * 60_000);
  if (rule.quietHoursStart && rule.quietHoursEnd) {
    const start = toMin(rule.quietHoursStart);
    const end = toMin(rule.quietHoursEnd);
    const cur = localMinutes(at, rule.quietHoursTimezone);
    const inQuiet = start <= end ? cur >= start && cur < end : cur >= start || cur < end;
    if (inQuiet) {
      const wait = (end - cur + 1440) % 1440;
      at = new Date(at.getTime() + wait * 60_000);
    }
  }
  return at;
}

export async function notify(n: NotifyInput) {
  const db = await getDb();
  const nid = id("ntf");
  await db.insert(s.notifications).values({ id: nid, workspaceId: n.workspaceId, projectId: n.projectId ?? null, category: n.category, eventType: n.eventType, title: n.title, message: n.message, href: n.href ?? null, data: n.data ?? {} });

  // Workspace webhooks (Slack incoming webhooks and signed custom webhooks)
  const hooks = await db.select().from(s.webhooks).where(and(eq(s.webhooks.workspaceId, n.workspaceId), eq(s.webhooks.enabled, true)));
  for (const h of hooks) if (h.categories.includes(n.category)) await enqueue("deliver_notification", { notificationId: nid, webhookId: h.id }, { maxAttempts: 5 });

  // Each member's own rule decides their channels and timing
  const people = await db.select({ userId: s.memberships.userId }).from(s.memberships).where(eq(s.memberships.workspaceId, n.workspaceId));
  const now = new Date();
  const rows: (typeof s.notificationOutbox.$inferInsert)[] = [];
  for (const p of people) {
    const rule = (await rulesFor(n.workspaceId, p.userId)).find((r) => r.category === n.category);
    if (!rule?.isActive) continue;
    const at = deliveryTime(now, rule, n.category);
    for (const ch of rule.channels) if (ch !== "chat" && ch !== "custom_webhook") rows.push({ id: id("obx"), workspaceId: n.workspaceId, userId: p.userId, channel: ch, notificationId: nid, sendAfter: at });
  }
  if (rows.length) {
    await db.insert(s.notificationOutbox).values(rows);
    // Due now: send right away rather than waiting for the next tick
    if (rows.some((r) => r.sendAfter <= new Date(now.getTime() + 1000))) await enqueue("flush_outbox", {}, { maxAttempts: 2 });
  }
  return nid;
}

const PRIORITY: Record<NotificationCategory, string> = { action_required: "high", error: "high", completion: "normal", insight: "normal", status_update: "low" };

export function appUrl(path = "") {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "") + path;
}

// v1= hex HMAC-SHA256 of "<timestamp>.<raw body>" keyed by the webhook's
// signing secret. Receivers reject timestamps older than 300 s.
export function sign(secret: string, timestamp: number, body: string) {
  return "v1=" + crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export async function deliver(notificationId: string, webhookId: string) {
  const db = await getDb();
  const [n] = await db.select().from(s.notifications).where(eq(s.notifications.id, notificationId));
  const [h] = await db.select().from(s.webhooks).where(eq(s.webhooks.id, webhookId));
  if (!n || !h || !h.enabled) return;
  const href = n.href ? appUrl(n.href) : appUrl();
  let body: string;
  if (h.kind === "slack") {
    body = JSON.stringify({ text: `*${n.title}*\n${n.message}\n<${href}|Open in Citewise>` });
  } else {
    body = JSON.stringify({
      event: "notification",
      notification: {
        title: n.title,
        message: n.message,
        priority: PRIORITY[n.category],
        timestamp: n.createdAt.toISOString(),
        // Ids and a link only: never drafts, diffs or pull request contents
        data: { type: `geo_${n.category}`, geoEventType: n.eventType, projectId: n.projectId, dashboardHref: href, ...pickIds(n.data) },
      },
    });
  }
  const ts = Math.floor(Date.now() / 1000);
  const headers: Record<string, string> = { "content-type": "application/json", "user-agent": "Citewise-Webhooks/1.0" };
  if (h.kind === "custom") {
    headers["x-citewise-webhook-id"] = h.id;
    headers["x-citewise-timestamp"] = String(ts);
    headers["x-citewise-signature"] = sign(h.signingSecret, ts, body);
  }
  const res = await fetch(h.url, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) });
  await db.update(s.webhooks).set({ lastStatus: res.status, lastDeliveredAt: new Date() }).where(eq(s.webhooks.id, h.id));
  if (!res.ok) throw new Error(`Webhook ${h.id} answered ${res.status}`);
}

function pickIds(data: Record<string, unknown> | null) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data ?? {})) if (/Id$/.test(k) && (typeof v === "string" || typeof v === "number")) out[k] = v;
  return out;
}

// Send what is due. Several notifications for the same person and channel
// that came due together go out as one digest message.
export async function flushOutbox() {
  const db = await getDb();
  const due = await db
    .select({ o: s.notificationOutbox, n: s.notifications })
    .from(s.notificationOutbox)
    .innerJoin(s.notifications, eq(s.notifications.id, s.notificationOutbox.notificationId))
    .where(and(isNull(s.notificationOutbox.sentAt), lte(s.notificationOutbox.sendAfter, new Date())))
    .orderBy(asc(s.notificationOutbox.sendAfter))
    .limit(200);
  const groups = new Map<string, typeof due>();
  for (const d of due) {
    const k = `${d.o.workspaceId}:${d.o.userId}:${d.o.channel}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(d);
  }
  const { sendToPerson } = await import("@/lib/channels");
  for (const items of groups.values()) {
    const { workspaceId, userId, channel } = items[0].o;
    const ids = items.map((i) => i.o.id);
    const title = items.length === 1 ? items[0].n.title : `${items.length} updates from Citewise`;
    const lines = items.map((i) => ({ title: i.n.title, message: i.n.message, href: i.n.href ? appUrl(i.n.href) : null }));
    try {
      await sendToPerson({ workspaceId, userId, channel }, { title, lines });
      await db.update(s.notificationOutbox).set({ sentAt: new Date() }).where(inArray(s.notificationOutbox.id, ids));
    } catch (e) {
      // A channel that is not set up is not retried forever
      await db.update(s.notificationOutbox).set({ sentAt: new Date(), error: (e as Error).message.slice(0, 300) }).where(inArray(s.notificationOutbox.id, ids));
    }
  }
}

// Refuse private, loopback and metadata addresses for webhook targets.
export function isPublicHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return false;
    if (/^(10\.|127\.|169\.254\.|192\.168\.|0\.)/.test(h)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (h.startsWith("[") || h === "metadata.google.internal") return false;
    return true;
  } catch {
    return false;
  }
}
