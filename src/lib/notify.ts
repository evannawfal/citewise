import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { NotificationCategory } from "@/db/schema";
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
};

export async function notify(n: NotifyInput) {
  const db = await getDb();
  const nid = id("ntf");
  await db.insert(s.notifications).values({ id: nid, ...n, projectId: n.projectId ?? null, href: n.href ?? null });
  const hooks = await db.select().from(s.webhooks).where(and(eq(s.webhooks.workspaceId, n.workspaceId), eq(s.webhooks.enabled, true)));
  for (const h of hooks) if (h.categories.includes(n.category)) await enqueue("deliver_notification", { notificationId: nid, webhookId: h.id }, { maxAttempts: 5 });
  return nid;
}

const PRIORITY: Record<NotificationCategory, string> = { action_required: "high", error: "high", completion: "normal", insight: "normal", status_update: "low" };

export function appUrl(path = "") {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "") + path;
}

// Signature: v1= hex HMAC-SHA256 of "<timestamp>.<raw body>" keyed by the
// webhook's signing secret. Receivers reject timestamps older than 300 s.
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
        data: { type: `geo_${n.category}`, geoEventType: n.eventType, projectId: n.projectId, dashboardHref: href },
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
