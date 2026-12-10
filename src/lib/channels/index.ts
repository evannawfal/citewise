import crypto from "node:crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Channel } from "@/db/schema";
import { id } from "@/lib/ids";

// Messaging apps work two ways: notifications go out to a linked person, and
// a person can message the bot to talk to the agent. A person links an app
// by sending the bot a one-time code shown on the Messaging page.

export type ExternalChannel = Exclude<Channel, "chat" | "custom_webhook">;

export const CHANNELS: { id: ExternalChannel; label: string; env: string[]; how: string }[] = [
  { id: "email", label: "Email", env: ["RESEND_API_KEY", "EMAIL_FROM"], how: `Notifications go to your sign-in address. To talk to the agent by email, send link CODE from your own address to ${process.env.EMAIL_REPLY_TO ?? "the Citewise inbound address"}` },
  { id: "slack", label: "Slack", env: ["SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET"], how: "Send the Citewise app a direct message: link CODE" },
  { id: "discord", label: "Discord", env: ["DISCORD_BOT_TOKEN", "DISCORD_PUBLIC_KEY", "DISCORD_APPLICATION_ID"], how: "Run /citewise link CODE in any server with the bot, or in a DM" },
  { id: "telegram", label: "Telegram", env: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET"], how: "Open the bot and send /start CODE" },
  { id: "whatsapp", label: "WhatsApp", env: ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_APP_SECRET"], how: "Send link CODE to the business number" },
];

export const channelConfigured = (c: ExternalChannel) => CHANNELS.find((x) => x.id === c)!.env.every((k) => !!process.env[k]);

type Message = { title: string; lines: { title: string; message: string; href: string | null }[] };

function asText(m: Message) {
  if (m.lines.length === 1) {
    const l = m.lines[0];
    return `${l.title}\n${l.message}${l.href ? `\n${l.href}` : ""}`;
  }
  return `${m.title}\n\n${m.lines.map((l) => `- ${l.title}: ${l.message}${l.href ? ` ${l.href}` : ""}`).join("\n")}`;
}

export async function sendToPerson(to: { workspaceId: string; userId: string; channel: Channel }, msg: Message) {
  const db = await getDb();
  if (to.channel === "email") {
    const [u] = await db.select().from(s.users).where(eq(s.users.id, to.userId));
    return sendEmail(u.email, msg.title, asText(msg));
  }
  const [conn] = await db
    .select()
    .from(s.channelConnections)
    .where(and(eq(s.channelConnections.workspaceId, to.workspaceId), eq(s.channelConnections.userId, to.userId), eq(s.channelConnections.channel, to.channel as ExternalChannel), eq(s.channelConnections.status, "linked")));
  if (!conn?.externalId) throw new Error(`${to.channel} is not linked for this person`);
  return sendText(to.channel as ExternalChannel, conn.externalId, asText(msg), conn.config);
}

export async function replyInChannel(replyTo: { channel: string; externalId: string; meta?: Record<string, string> }, text: string, link: string) {
  const body = `${text.slice(0, 3500)}${text.length > 3500 ? "..." : ""}\n\n${link}`;
  if (replyTo.channel === "email") return sendEmail(replyTo.externalId, replyTo.meta?.subject ? `Re: ${replyTo.meta.subject}` : "Citewise", body, replyTo.meta?.messageId);
  if (replyTo.channel === "discord" && replyTo.meta?.interactionToken) return discordFollowup(replyTo.meta.interactionToken, body);
  return sendText(replyTo.channel as ExternalChannel, replyTo.externalId, body, replyTo.meta ?? {});
}

async function sendText(channel: ExternalChannel, to: string, text: string, config: Record<string, string>) {
  switch (channel) {
    case "slack": {
      const res = await fetch("https://slack.com/api/chat.postMessage", {
        method: "POST",
        headers: { authorization: `Bearer ${config.botToken ?? process.env.SLACK_BOT_TOKEN}`, "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ channel: config.dmChannel ?? to.split(":").pop(), text, unfurl_links: false }),
      });
      const j = (await res.json()) as { ok: boolean; error?: string };
      if (!j.ok) throw new Error(`Slack: ${j.error}`);
      return;
    }
    case "telegram": {
      const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: to, text, disable_web_page_preview: true }) });
      if (!res.ok) throw new Error(`Telegram answered ${res.status}`);
      return;
    }
    case "discord": {
      const dm = await discordApi<{ id: string }>("/users/@me/channels", { recipient_id: to });
      await discordApi(`/channels/${dm.id}/messages`, { content: text.slice(0, 1900) });
      return;
    }
    case "whatsapp": {
      // Free-form messages only reach people who wrote in the last 24 hours;
      // outside that window Meta requires an approved template
      const res = await fetch(`https://graph.facebook.com/v21.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text.slice(0, 4000), preview_url: false } }),
      });
      if (!res.ok) throw new Error(`WhatsApp answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return;
    }
    case "email":
      return sendEmail(to, "Citewise", text);
  }
}

export async function sendEmail(to: string, subject: string, text: string, inReplyTo?: string) {
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) throw new Error("Email is not configured (RESEND_API_KEY, EMAIL_FROM)");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: [to],
      subject,
      text,
      ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}),
      ...(inReplyTo ? { headers: { "In-Reply-To": inReplyTo, References: inReplyTo } } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function discordApi<T = unknown>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`https://discord.com/api/v10${path}`, { method: "POST", headers: { authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Discord answered ${res.status}`);
  return (await res.json()) as T;
}

async function discordFollowup(token: string, text: string) {
  // The token comes from a signed interaction, but it is still placed in a
  // URL path: accept only the characters Discord uses, so it can never
  // point the request at another path.
  if (!/^[A-Za-z0-9._-]{1,500}$/.test(token)) throw new Error("Unexpected Discord interaction token");
  const appId = encodeURIComponent(process.env.DISCORD_APPLICATION_ID ?? "");
  const res = await fetch(`https://discord.com/api/v10/webhooks/${appId}/${encodeURIComponent(token)}/messages/@original`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: text.slice(0, 1900) }) });
  if (!res.ok) throw new Error(`Discord answered ${res.status}`);
}

// --- Linking ----------------------------------------------------------------

export async function startLink(workspaceId: string, userId: string, channel: ExternalChannel) {
  const db = await getDb();
  await db.delete(s.channelConnections).where(and(eq(s.channelConnections.workspaceId, workspaceId), eq(s.channelConnections.userId, userId), eq(s.channelConnections.channel, channel), eq(s.channelConnections.status, "pending")));
  const code = crypto.randomBytes(4).toString("hex").slice(0, 6).toUpperCase();
  await db.insert(s.channelConnections).values({ id: id("chn"), workspaceId, userId, channel, linkCode: code });
  return code;
}

export async function unlink(workspaceId: string, userId: string, connectionId: string) {
  const db = await getDb();
  await db.delete(s.channelConnections).where(and(eq(s.channelConnections.id, connectionId), eq(s.channelConnections.workspaceId, workspaceId), eq(s.channelConnections.userId, userId)));
}

const LINK = /^\s*(?:\/start|\/link|link)\s+([A-Z0-9]{6})\s*$/i;

// Everything a messaging webhook hands over, after its signature checked out.
export type Inbound = { channel: ExternalChannel; externalId: string; label?: string; text: string; meta?: Record<string, string> };

export async function handleInbound(msg: Inbound): Promise<string | null> {
  const db = await getDb();
  const link = LINK.exec(msg.text);
  if (link) {
    const [pending] = await db
      .select()
      .from(s.channelConnections)
      .where(and(eq(s.channelConnections.channel, msg.channel), eq(s.channelConnections.linkCode, link[1].toUpperCase()), eq(s.channelConnections.status, "pending"), gt(s.channelConnections.createdAt, new Date(Date.now() - 3_600_000))));
    if (!pending) return "That code is not valid or has expired. Make a new one on the Messaging page.";
    await db
      .update(s.channelConnections)
      .set({ status: "linked", externalId: msg.externalId, label: msg.label ?? null, linkCode: null, config: msg.meta ?? {} })
      .where(eq(s.channelConnections.id, pending.id));
    return "Linked. Notifications will arrive here, and you can message me to ask about your AI visibility or have me do work.";
  }
  const [conn] = await db
    .select()
    .from(s.channelConnections)
    .where(and(eq(s.channelConnections.channel, msg.channel), eq(s.channelConnections.externalId, msg.externalId), eq(s.channelConnections.status, "linked")))
    .orderBy(desc(s.channelConnections.createdAt))
    .limit(1);
  // Every app, email included, needs the one-time code first: an address
  // alone never identifies a member
  const workspaceId = conn?.workspaceId;
  const userId = conn?.userId;
  if (!workspaceId || !userId) return "This account is not linked yet. Open Citewise, go to Messaging, and send the code it shows.";

  // One conversation per app and person, continued for 12 hours
  const { createThread, sendMessage } = await import("@/lib/chat/agent");
  const source = msg.channel;
  const [recent] = await db
    .select()
    .from(s.chatThreads)
    .where(and(eq(s.chatThreads.workspaceId, workspaceId), eq(s.chatThreads.userId, userId), eq(s.chatThreads.source, source), gt(s.chatThreads.updatedAt, new Date(Date.now() - 12 * 3_600_000))))
    .orderBy(desc(s.chatThreads.updatedAt))
    .limit(1);
  const [project] = await db.select({ id: s.projects.id }).from(s.projects).where(eq(s.projects.workspaceId, workspaceId)).orderBy(desc(s.projects.createdAt)).limit(1);
  const replyTo = { channel: msg.channel, externalId: msg.externalId, meta: msg.meta };
  const tid = recent && recent.status !== "running" ? recent.id : await createThread({ workspaceId, userId, projectId: project?.id ?? null, source, replyTo });
  if (recent && recent.id === tid) await db.update(s.chatThreads).set({ replyTo }).where(eq(s.chatThreads.id, tid));
  try {
    await sendMessage(tid, msg.text);
    return null; // the agent replies when it finishes
  } catch (e) {
    return (e as Error).message;
  }
}

// Inbound mail is trusted only when the receiving server checked it: DMARC
// pass, a DKIM signature from the From domain, or SPF pass for an envelope
// sender in the same domain. Postmark reports these in Authentication-Results
// (and SpamAssassin's X-Spam-Tests); other providers add the same headers.
// The address inside the last <...> of a header like `Name <a@b.c>`, or the
// whole value when there is none. Written without a regex: the obvious
// /.*<([^>]*)>.*/ backtracks quadratically on a long header full of "<",
// and these headers come from whoever sent the mail. `allowEmpty` keeps
// "<>" (a bounce's empty Return-Path) as "".
export function angleAddress(value: string, allowEmpty = false) {
  const open = value.lastIndexOf("<");
  const close = open < 0 ? -1 : value.indexOf(">", open + 1);
  if (close < 0 || (!allowEmpty && close === open + 1)) return value;
  return value.slice(open + 1, close);
}

export function senderAuthenticated(from: string, headers: { Name: string; Value: string }[]) {
  const domain = from.split("@")[1]?.toLowerCase();
  if (!domain) return false;
  const aligned = (d: string | undefined) => !!d && d.includes(".") && (d.toLowerCase() === domain || domain.endsWith(`.${d.toLowerCase()}`) || d.toLowerCase().endsWith(`.${domain}`));
  const get = (name: string) => headers.filter((h) => h.Name.toLowerCase() === name).map((h) => h.Value);
  for (const ar of get("authentication-results")) {
    const v = ar.toLowerCase();
    if (/\bdmarc=pass\b/.test(v)) return true;
    for (const m of v.matchAll(/\bdkim=pass\b[^;]*?header\.(?:d|i)=@?([a-z0-9.-]+)/g)) if (aligned(m[1].split("@").pop())) return true;
  }
  if (get("x-spam-tests").some((v) => /\bDKIM_VALID_AU\b/.test(v))) return true;
  const spfPass = get("received-spf").some((v) => /^\s*pass\b/i.test(v));
  const rp = get("return-path")[0];
  const envelope = rp === undefined ? undefined : angleAddress(rp, true).split("@")[1];
  return spfPass && aligned(envelope);
}

export function verifySlack(rawBody: string, ts: string | null, sig: string | null) {
  const secret = process.env.SLACK_SIGNING_SECRET;
  if (!secret || !ts || !sig || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const mine = "v0=" + crypto.createHmac("sha256", secret).update(`v0:${ts}:${rawBody}`).digest("hex");
  return mine.length === sig.length && crypto.timingSafeEqual(Buffer.from(mine), Buffer.from(sig));
}

export function verifyDiscord(rawBody: string, ts: string | null, sig: string | null) {
  const pub = process.env.DISCORD_PUBLIC_KEY;
  if (!pub || !ts || !sig) return false;
  try {
    // Ed25519 public key as DER: fixed prefix + 32 raw bytes
    const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(pub, "hex")]), format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(ts + rawBody), key, Buffer.from(sig, "hex"));
  } catch {
    return false;
  }
}

export function verifyMeta(rawBody: string, sig: string | null) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !sig) return false;
  const mine = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return mine.length === sig.length && crypto.timingSafeEqual(Buffer.from(mine), Buffer.from(sig));
}
