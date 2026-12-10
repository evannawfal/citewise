import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { enqueue } from "@/lib/jobs/queue";
import { llmJson } from "@/lib/llm";
import { loadProjectContext } from "@/lib/data/context";
import * as credits from "@/lib/credits";
import { CREDIT_COSTS } from "@/lib/plans";
import { notify } from "@/lib/notify";
import { inWindow, nextInWindow } from "@/lib/time";
import * as gmail from "./gmail";
import { verifierConfigured, verifyEmail } from "./leads";
import { isOptOutReply } from "./optout";

export class OutreachError extends Error {}

// --- Inboxes ------------------------------------------------------------------

// New sending accounts start low and ramp up daily, so a fresh inbox does not
// look like a spammer. Workspace accounts start higher than consumer Gmail.
const RAMP = { gmail: { start: 15, step: 5, max: 80 }, workspace: { start: 25, step: 8, max: 150 } };

export function dailyCapacity(inbox: { provider: "gmail" | "workspace"; dailyCap: number; warmupStartedAt: Date }, now = new Date()) {
  const r = RAMP[inbox.provider];
  const days = Math.max(0, Math.floor((now.getTime() - inbox.warmupStartedAt.getTime()) / 86_400_000));
  return Math.min(inbox.dailyCap, r.start + r.step * days, r.max);
}

export async function createInbox(workspaceId: string, connectionId: string) {
  const db = await getDb();
  const p = await gmail.profile(connectionId);
  const aliases = await gmail.sendAsAliases(connectionId).catch(() => []);
  const provider = /@(gmail|googlemail)\.com$/i.test(p.emailAddress) ? "gmail" : "workspace";
  const iid = id("ibx");
  await db.insert(s.inboxes).values({
    id: iid,
    workspaceId,
    connectionId,
    email: p.emailAddress,
    fromName: aliases.find((a) => a.isPrimary)?.displayName || null,
    aliases: aliases.map((a) => a.sendAsEmail),
    provider,
    dailyCap: RAMP[provider].max,
  });
  return iid;
}

// --- Campaigns and drafts ---------------------------------------------------------

// A connected inbox is someone's own mailbox: only that person or a
// workspace admin can change it, put it on a campaign or send from it.
export type Actor = { userId: string; role: string };

export async function assertCanUseInboxes(workspaceId: string, actor: Actor, inboxIds: string[]) {
  if (!inboxIds.length || actor.role === "owner" || actor.role === "admin") return;
  const db = await getDb();
  const rows = await db
    .select({ id: s.inboxes.id, email: s.inboxes.email, owner: s.googleConnections.userId })
    .from(s.inboxes)
    .innerJoin(s.googleConnections, eq(s.googleConnections.id, s.inboxes.connectionId))
    .where(and(inArray(s.inboxes.id, inboxIds), eq(s.inboxes.workspaceId, workspaceId)));
  const theirs = rows.filter((r) => r.owner !== actor.userId);
  if (theirs.length) throw new OutreachError(`Only the person who connected ${theirs.map((r) => r.email).join(", ")}, or an admin, can use ${theirs.length === 1 ? "that inbox" : "those inboxes"}.`);
}

// The workspace's inboxes, each marked with whether this person may use it.
export async function inboxesFor(workspaceId: string, actor: Actor) {
  const db = await getDb();
  const rows = await db.select({ b: s.inboxes, owner: s.googleConnections.userId }).from(s.inboxes).innerJoin(s.googleConnections, eq(s.googleConnections.id, s.inboxes.connectionId)).where(eq(s.inboxes.workspaceId, workspaceId));
  return rows.map((r) => ({ ...r.b, usable: actor.role === "owner" || actor.role === "admin" || r.owner === actor.userId }));
}

export async function createCampaign(projectId: string, input: { name: string; goal: string; actionId?: string | null; subjectTemplate?: string; bodyTemplate?: string; voiceSample?: string; followUpDays?: number | null; followUpTemplate?: string; inboxIds?: string[] }) {
  const db = await getDb();
  const cid = id("cmp");
  await db.insert(s.campaigns).values({ id: cid, projectId, ...input, inboxIds: input.inboxIds ?? [], followUpDays: input.followUpDays ?? null });
  return cid;
}

const merge = (tpl: string, c: typeof s.contacts.$inferSelect) =>
  tpl
    .replace(/\{\{\s*first_?name\s*\}\}/gi, c.firstName ?? "there")
    .replace(/\{\{\s*last_?name\s*\}\}/gi, c.lastName ?? "")
    .replace(/\{\{\s*company\s*\}\}/gi, c.company ?? c.domain ?? "your team")
    .replace(/\{\{\s*title\s*\}\}/gi, c.title ?? "");

// Add people to a campaign. Each gets a draft written for them in the
// background; nothing is sent until a person approves it.
export async function addRecipients(campaignId: string, contactIds: string[]) {
  const db = await getDb();
  const [cmp] = await db.select().from(s.campaigns).where(eq(s.campaigns.id, campaignId));
  if (!cmp) throw new OutreachError("No such campaign.");
  const existing = new Set((await db.select({ c: s.outreachMessages.contactId }).from(s.outreachMessages).where(eq(s.outreachMessages.campaignId, campaignId))).map((r) => r.c));
  const people = await db.select().from(s.contacts).where(inArray(s.contacts.id, contactIds));
  let added = 0;
  for (const c of people) {
    if (existing.has(c.id)) continue;
    const mid = id("out");
    if (!c.email || c.unsubscribedAt) {
      await db.insert(s.outreachMessages).values({ id: mid, campaignId, contactId: c.id, status: "skipped", skipReason: c.unsubscribedAt ? "Opted out" : "No email address" });
      continue;
    }
    await db.insert(s.outreachMessages).values({ id: mid, campaignId, contactId: c.id, status: "drafting" });
    await enqueue("outreach", { op: "draft", messageId: mid }, { maxAttempts: 2 });
    added++;
  }
  return { added };
}

const Draft = z.object({ subject: z.string(), body: z.string() });

export async function draftMessage(messageId: string) {
  const db = await getDb();
  const [m] = await db.select().from(s.outreachMessages).where(eq(s.outreachMessages.id, messageId));
  if (!m || m.status !== "drafting") return;
  const [cmp] = await db.select().from(s.campaigns).where(eq(s.campaigns.id, m.campaignId));
  const [c] = await db.select().from(s.contacts).where(eq(s.contacts.id, m.contactId));
  const ctx = await loadProjectContext(cmp.projectId);
  const [action] = cmp.actionId ? await db.select().from(s.actions).where(eq(s.actions.id, cmp.actionId)) : [];
  const template = m.step === 1 ? cmp.bodyTemplate : cmp.followUpTemplate;
  // A template with no goal-writing asked for is merged, not rewritten (free)
  if (template && !cmp.voiceSample && cmp.goal.trim().length < 8) {
    await db.update(s.outreachMessages).set({ subject: merge(cmp.subjectTemplate ?? cmp.name, c), body: merge(template, c), status: "draft" }).where(eq(s.outreachMessages.id, m.id));
    return;
  }
  await credits.ensure(ctx.project.workspaceId, CREDIT_COSTS.email_draft);
  const out = await llmJson({
    name: "outreach_email",
    tier: "fast",
    effort: "low",
    system: [
      "You write one short cold email from a person at the company to one recipient. Plain text, no markdown, under 130 words, one clear ask.",
      "Open with something specific to the recipient (their role, company or what they publish), never with flattery or 'I hope this finds you well'.",
      "Use only the company facts given; never invent customers, numbers or results. No links unless given.",
      cmp.voiceSample ? "Match the writing style of the sample emails: sentence length, greeting and sign-off, formality, punctuation habits. Do not copy their content." : "",
      m.step > 1 ? "This is a follow-up in the same thread: two or three sentences, add one new reason, no guilt-tripping." : "",
      "End with the sender's first name only; the signature is added separately.",
    ]
      .filter(Boolean)
      .join(" "),
    user: [
      `Company: ${ctx.brand.name} (${ctx.ownedDomain}). ${ctx.brand.positioning ?? ""}`,
      `Facts:\n${ctx.brand.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "(none)"}`,
      `Campaign goal: ${cmp.goal}`,
      action ? `Why this matters: ${action.title}. ${action.why}${action.targetUrl ? ` Page: ${action.targetUrl}` : ""}` : "",
      template ? `Template to follow (merge fields already filled):\n${merge(template, c)}` : "",
      cmp.voiceSample ? `Sample emails for style:\n${cmp.voiceSample.slice(0, 4000)}` : "",
      `Recipient: ${[c.firstName, c.lastName].filter(Boolean).join(" ") || "unknown name"}, ${c.title ?? "role unknown"} at ${c.company ?? c.domain ?? "unknown company"}. ${c.notes ?? ""}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    schema: Draft,
    projectId: cmp.projectId,
  });
  await db.update(s.outreachMessages).set({ subject: out.subject.slice(0, 200), body: out.body, status: "draft" }).where(eq(s.outreachMessages.id, m.id));
  await credits.charge(ctx.project.workspaceId, CREDIT_COSTS.email_draft, "Personalized email", m.id, "email_draft");
}

export async function editMessage(messageId: string, patch: { subject?: string; body?: string; cc?: string | null; bcc?: string | null }) {
  const db = await getDb();
  await db.update(s.outreachMessages).set(patch).where(and(eq(s.outreachMessages.id, messageId), inArray(s.outreachMessages.status, ["draft", "approved", "failed"])));
}

// Approve drafts. The verification gate runs here: invalid addresses are
// skipped, unknown ones are checked first when a verifier is configured.
export async function approve(campaignId: string, messageIds: string[] | "all", actor: Actor) {
  const db = await getDb();
  const [cmp] = await db.select({ c: s.campaigns, workspaceId: s.projects.workspaceId }).from(s.campaigns).innerJoin(s.projects, eq(s.projects.id, s.campaigns.projectId)).where(eq(s.campaigns.id, campaignId)).then((r) => r.map((x) => ({ ...x.c, workspaceId: x.workspaceId })));
  if (!cmp.inboxIds.length) throw new OutreachError("Pick at least one sending inbox for this campaign first.");
  await assertCanUseInboxes(cmp.workspaceId, actor, cmp.inboxIds);
  const rows = await db
    .select({ m: s.outreachMessages, c: s.contacts })
    .from(s.outreachMessages)
    .innerJoin(s.contacts, eq(s.contacts.id, s.outreachMessages.contactId))
    .where(and(eq(s.outreachMessages.campaignId, campaignId), eq(s.outreachMessages.status, "draft"), messageIds === "all" ? sql`true` : inArray(s.outreachMessages.id, messageIds)));
  let approved = 0;
  let skipped = 0;
  for (const { m, c } of rows) {
    let status = c.emailStatus;
    if (status === "unknown" && verifierConfigured() && c.email) {
      status = await verifyEmail(c.email).catch(() => "unknown" as const);
      await db.update(s.contacts).set({ emailStatus: status, verifiedAt: new Date() }).where(eq(s.contacts.id, c.id));
    }
    if (status === "invalid") {
      await db.update(s.outreachMessages).set({ status: "skipped", skipReason: "Address failed verification" }).where(eq(s.outreachMessages.id, m.id));
      skipped++;
      continue;
    }
    await db.update(s.outreachMessages).set({ status: "approved" }).where(eq(s.outreachMessages.id, m.id));
    approved++;
  }
  if (approved) {
    await db.update(s.campaigns).set({ status: "active" }).where(eq(s.campaigns.id, campaignId));
    await schedule(campaignId);
  }
  return { approved, skipped };
}

// Spread approved messages over the campaign's inboxes. Each inbox sends
// only inside its own window and days, up to its warm-up capacity, with a
// randomized gap between sends; a recipient with a known timezone also gets
// it during their working hours. The inbox with the earliest free slot takes
// the next message, which rotates sends across inboxes.
export async function schedule(campaignId: string) {
  const db = await getDb();
  const [cmp] = await db.select().from(s.campaigns).where(eq(s.campaigns.id, campaignId));
  const boxes = await db.select().from(s.inboxes).where(and(inArray(s.inboxes.id, cmp.inboxIds.length ? cmp.inboxIds : ["-"]), eq(s.inboxes.status, "active")));
  if (!boxes.length) return 0;
  const pending = await db
    .select({ m: s.outreachMessages, c: s.contacts })
    .from(s.outreachMessages)
    .innerJoin(s.contacts, eq(s.contacts.id, s.outreachMessages.contactId))
    .where(and(eq(s.outreachMessages.campaignId, campaignId), eq(s.outreachMessages.status, "approved")))
    .orderBy(asc(s.outreachMessages.createdAt));
  const now = new Date();
  // Per inbox: the last booked send and the sends booked per local day
  const state = new Map<string, { cursor: Date; perDay: Map<string, number>; gapMin: number }>();
  for (const b of boxes) {
    const booked = await db
      .select({ at: sql<Date>`coalesce(${s.outreachMessages.sentAt}, ${s.outreachMessages.scheduledAt})` })
      .from(s.outreachMessages)
      .where(and(eq(s.outreachMessages.inboxId, b.id), inArray(s.outreachMessages.status, ["scheduled", "sent", "replied"]), gte(sql`coalesce(${s.outreachMessages.sentAt}, ${s.outreachMessages.scheduledAt})`, new Date(now.getTime() - 86_400_000))));
    const perDay = new Map<string, number>();
    let last = now;
    for (const r of booked) {
      const at = new Date(r.at);
      const k = dayKey(at, b.timezone);
      perDay.set(k, (perDay.get(k) ?? 0) + 1);
      if (at > last) last = at;
    }
    const windowMin = Math.max(30, minutesBetween(b.windowStart, b.windowEnd));
    state.set(b.id, { cursor: last, perDay, gapMin: Math.max(4, windowMin / Math.max(1, dailyCapacity(b))) });
  }
  let booked = 0;
  for (const { m, c } of pending) {
    let best: { box: (typeof boxes)[number]; at: Date } | null = null;
    for (const b of boxes) {
      const st = state.get(b.id)!;
      const cap = dailyCapacity(b);
      const jitter = 0.7 + Math.random() * 0.6;
      const from = new Date(Math.max(now.getTime(), st.cursor.getTime() + st.gapMin * jitter * 60_000));
      const at = nextInWindow(from, (d) => inWindow(d, b.timezone, b.windowStart, b.windowEnd, b.sendDays) && (st.perDay.get(dayKey(d, b.timezone)) ?? 0) < cap && (!c.timezone || inWindow(d, c.timezone, "08:00", "18:00", [1, 2, 3, 4, 5])));
      if (at && (!best || at < best.at)) best = { box: b, at };
    }
    if (!best) break;
    const st = state.get(best.box.id)!;
    st.cursor = best.at;
    const k = dayKey(best.at, best.box.timezone);
    st.perDay.set(k, (st.perDay.get(k) ?? 0) + 1);
    await db.update(s.outreachMessages).set({ status: "scheduled", inboxId: best.box.id, scheduledAt: best.at }).where(eq(s.outreachMessages.id, m.id));
    await enqueue("outreach", { op: "send", messageId: m.id }, { delayMs: Math.max(0, best.at.getTime() - Date.now()), maxAttempts: 3 });
    booked++;
  }
  return booked;
}

const dayKey = (d: Date, tz: string) => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
};
const minutesBetween = (a: string, b: string) => {
  const [ah, am] = a.split(":").map(Number);
  const [bh, bm] = b.split(":").map(Number);
  return bh * 60 + (bm || 0) - (ah * 60 + (am || 0));
};

export async function sendOne(messageId: string) {
  const db = await getDb();
  const [m] = await db.select().from(s.outreachMessages).where(eq(s.outreachMessages.id, messageId));
  if (!m || m.status !== "scheduled" || !m.inboxId) return;
  if (m.scheduledAt && m.scheduledAt.getTime() > Date.now() + 60_000) return; // a newer schedule owns it
  const [cmp] = await db.select().from(s.campaigns).where(eq(s.campaigns.id, m.campaignId));
  if (cmp.status === "paused") return;
  const [c] = await db.select().from(s.contacts).where(eq(s.contacts.id, m.contactId));
  const [box] = await db.select().from(s.inboxes).where(eq(s.inboxes.id, m.inboxId));
  if (!c?.email || c.unsubscribedAt) {
    await db.update(s.outreachMessages).set({ status: "skipped", skipReason: "Opted out or no address" }).where(eq(s.outreachMessages.id, m.id));
    return;
  }
  // A reply to an earlier step stops the sequence
  if (m.step > 1) {
    const [prev] = await db.select().from(s.outreachMessages).where(and(eq(s.outreachMessages.campaignId, m.campaignId), eq(s.outreachMessages.contactId, m.contactId), eq(s.outreachMessages.step, m.step - 1)));
    if (prev?.status === "replied") {
      await db.update(s.outreachMessages).set({ status: "skipped", skipReason: "They replied" }).where(eq(s.outreachMessages.id, m.id));
      return;
    }
  }
  const [prev] = m.step > 1 ? await db.select().from(s.outreachMessages).where(and(eq(s.outreachMessages.campaignId, m.campaignId), eq(s.outreachMessages.contactId, m.contactId), eq(s.outreachMessages.step, 1))) : [];
  // Claim the row before Gmail is called, so two runners or a retry cannot send
  // it twice. The column has no "sending" value, so a claimed row reads as
  // failed with a note: if this process dies before the next update, the row
  // stays visible and nothing resends it until a person has checked Gmail.
  const claimed = await db
    .update(s.outreachMessages)
    .set({ status: "failed", error: "Sending was interrupted before it finished. Check the Sent folder in Gmail before trying again." })
    .where(and(eq(s.outreachMessages.id, m.id), eq(s.outreachMessages.status, "scheduled")))
    .returning({ id: s.outreachMessages.id });
  if (!claimed.length) return;
  try {
    const inReplyTo = prev?.gmailMessageId ? await gmail.messageIdHeader(box.connectionId, prev.gmailMessageId) : null;
    const body = box.signature ? `${m.body}\n\n${box.signature}` : m.body;
    const raw = gmail.buildMessage({ from: box.sendAs ?? box.email, fromName: box.fromName, to: c.email, cc: m.cc, bcc: m.bcc, subject: prev ? `Re: ${prev.subject}` : m.subject, body, inReplyTo });
    const sent = await gmail.send(box.connectionId, raw, prev?.gmailThreadId);
    await db.update(s.outreachMessages).set({ status: "sent", sentAt: new Date(), gmailMessageId: sent.id, gmailThreadId: sent.threadId, error: null }).where(eq(s.outreachMessages.id, m.id));
    await db
      .insert(s.inboxThreads)
      .values({ id: id("ith"), inboxId: box.id, gmailThreadId: sent.threadId, subject: m.subject, contactId: c.id, campaignId: cmp.id, lastMessageAt: new Date(), unread: false })
      .onConflictDoNothing();
    if (cmp.actionId) {
      const ex = await import("@/lib/actions/execute");
      await ex.reportSent(cmp.actionId, "outreach").catch(() => {});
    }
  } catch (e) {
    await db.update(s.outreachMessages).set({ status: "failed", error: (e as Error).message.slice(0, 400) }).where(eq(s.outreachMessages.id, m.id));
    throw e;
  }
}

// Read replies into the inbox, mark messages replied, and queue follow-ups
// for people who have not answered after the campaign's wait.
export async function syncInbox(inboxId: string) {
  const db = await getDb();
  const [box] = await db.select().from(s.inboxes).where(eq(s.inboxes.id, inboxId));
  if (!box) return;
  const threads = await db.select().from(s.inboxThreads).where(and(eq(s.inboxThreads.inboxId, inboxId), gte(s.inboxThreads.lastMessageAt, new Date(Date.now() - 45 * 86_400_000)))).orderBy(desc(s.inboxThreads.lastMessageAt)).limit(100);
  for (const t of threads) {
    const g = await gmail.thread(box.connectionId, t.gmailThreadId).catch(() => null);
    if (!g?.messages) continue;
    let replied = false;
    let optedOut = false;
    let last = t.lastMessageAt;
    // Only the contact's own address can opt them out, not a colleague answering
    const [contact] = t.contactId ? await db.select({ email: s.contacts.email, unsubscribedAt: s.contacts.unsubscribedAt }).from(s.contacts).where(and(eq(s.contacts.id, t.contactId), eq(s.contacts.workspaceId, box.workspaceId))) : [];
    const contactEmail = contact && !contact.unsubscribedAt ? (contact.email ?? "").toLowerCase() : "";
    for (const gm of g.messages) {
      const from = gmail.header(gm, "From");
      const out = from.toLowerCase().includes(box.email.toLowerCase()) || box.aliases.some((a) => from.toLowerCase().includes(a.toLowerCase()));
      const at = new Date(Number(gm.internalDate));
      if (!out) replied = true;
      if (!out && contactEmail && !optedOut && from.toLowerCase().includes(contactEmail) && isOptOutReply(gmail.stripQuoted(gmail.plainText(gm.payload)))) optedOut = true;
      if (at > last) last = at;
      await db
        .insert(s.inboxMessages)
        .values({ id: id("imsg"), threadId: t.id, gmailMessageId: gm.id, direction: out ? "out" : "in", fromAddr: from, toAddr: gmail.header(gm, "To"), sentAt: at, snippet: gm.snippet ?? null, bodyText: gmail.stripQuoted(gmail.plainText(gm.payload)).slice(0, 20_000) })
        .onConflictDoNothing();
    }
    if (optedOut && t.contactId) await optOutContact(box.workspaceId, t.contactId);
    if (replied && !t.hasReply) {
      await db.update(s.inboxThreads).set({ hasReply: true, unread: true, lastMessageAt: last }).where(eq(s.inboxThreads.id, t.id));
      await db.update(s.outreachMessages).set({ status: "replied" }).where(and(eq(s.outreachMessages.gmailThreadId, t.gmailThreadId), eq(s.outreachMessages.status, "sent")));
      const [cmp] = t.campaignId ? await db.select().from(s.campaigns).where(eq(s.campaigns.id, t.campaignId)) : [];
      if (cmp) await notify({ workspaceId: box.workspaceId, projectId: cmp.projectId, category: "action_required", eventType: "outreach.reply", title: "New reply", message: `${t.subject} (${cmp.name})`, href: `/p/${cmp.projectId}/outreach/inbox?thread=${t.id}`, data: { threadId: t.id, campaignId: cmp.id } });
    } else if (last > t.lastMessageAt) await db.update(s.inboxThreads).set({ lastMessageAt: last }).where(eq(s.inboxThreads.id, t.id));
  }
  await db.update(s.inboxes).set({ lastSyncAt: new Date() }).where(eq(s.inboxes.id, inboxId));
}

// Record the opt-out and stop everything still waiting to go to this person,
// in every campaign of the workspace. Safe to run again on the same reply.
async function optOutContact(workspaceId: string, contactId: string) {
  const db = await getDb();
  await db.update(s.contacts).set({ unsubscribedAt: new Date() }).where(and(eq(s.contacts.id, contactId), eq(s.contacts.workspaceId, workspaceId), sql`${s.contacts.unsubscribedAt} is null`));
  const campaignIds = db.select({ id: s.campaigns.id }).from(s.campaigns).innerJoin(s.projects, eq(s.projects.id, s.campaigns.projectId)).where(eq(s.projects.workspaceId, workspaceId));
  await db
    .update(s.outreachMessages)
    .set({ status: "skipped", skipReason: "They asked to opt out", scheduledAt: null })
    .where(and(eq(s.outreachMessages.contactId, contactId), inArray(s.outreachMessages.campaignId, campaignIds), inArray(s.outreachMessages.status, ["drafting", "draft", "approved", "scheduled"])));
}

export async function queueFollowUps() {
  const db = await getDb();
  const cmps = await db.select().from(s.campaigns).where(and(eq(s.campaigns.status, "active"), sql`${s.campaigns.followUpDays} is not null`));
  for (const cmp of cmps) {
    const due = await db
      .select()
      .from(s.outreachMessages)
      .where(and(eq(s.outreachMessages.campaignId, cmp.id), eq(s.outreachMessages.step, 1), eq(s.outreachMessages.status, "sent"), lte(s.outreachMessages.sentAt, new Date(Date.now() - cmp.followUpDays! * 86_400_000))));
    for (const m of due) {
      const [has] = await db.select({ id: s.outreachMessages.id }).from(s.outreachMessages).where(and(eq(s.outreachMessages.campaignId, cmp.id), eq(s.outreachMessages.contactId, m.contactId), eq(s.outreachMessages.step, 2)));
      if (has) continue;
      const fid = id("out");
      await db.insert(s.outreachMessages).values({ id: fid, campaignId: cmp.id, contactId: m.contactId, step: 2, status: "drafting", subject: m.subject });
      await enqueue("outreach", { op: "draft", messageId: fid }, { maxAttempts: 2 });
    }
  }
}

export async function syncAllInboxes() {
  const db = await getDb();
  const boxes = await db.select({ id: s.inboxes.id }).from(s.inboxes).where(and(eq(s.inboxes.status, "active"), sql`${s.inboxes.lastSyncAt} is null or ${s.inboxes.lastSyncAt} < now() - interval '10 minutes'`));
  for (const b of boxes) await enqueue("outreach", { op: "sync", inboxId: b.id }, { maxAttempts: 1 });
  await queueFollowUps();
}

export async function campaignStats(campaignId: string) {
  const db = await getDb();
  const rows = await db.select({ status: s.outreachMessages.status, n: sql<number>`count(*)::int` }).from(s.outreachMessages).where(eq(s.outreachMessages.campaignId, campaignId)).groupBy(s.outreachMessages.status);
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)])) as Record<string, number>;
}

export async function setCampaignStatus(campaignId: string, status: "active" | "paused" | "done") {
  const db = await getDb();
  await db.update(s.campaigns).set({ status }).where(eq(s.campaigns.id, campaignId));
  if (status === "active") await schedule(campaignId);
  if (status === "done") await db.update(s.outreachMessages).set({ status: "skipped", skipReason: "Campaign ended", scheduledAt: null }).where(and(eq(s.outreachMessages.campaignId, campaignId), inArray(s.outreachMessages.status, ["scheduled", "approved"])));
}

