"use server";

import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { str, list, done, guard } from "@/lib/action-helpers";

// --- Outreach --------------------------------------------------------------------
export async function contactsImport(pid: string, fd: FormData) {
  return guard(pid, "/outreach/contacts", async ({ session }) => {
    const csv = str(fd, "csv");
    if (!csv) throw new Error("Choose a CSV file first.");
    return (await import("@/lib/outreach/contacts")).importCsv(session.workspaceId, csv, list(str(fd, "tags")));
  }, (r) => `Imported: ${r.added} added, ${r.updated} updated, ${r.skipped} skipped${r.unmapped.length ? `. Ignored columns: ${r.unmapped.join(", ")}` : ""}.`);
}

export async function contactsAdd(pid: string, fd: FormData) {
  return guard(pid, "/outreach/contacts", async ({ session }) => (await import("@/lib/outreach/contacts")).upsertContacts(session.workspaceId, [{ email: str(fd, "email") || undefined, firstName: str(fd, "firstName") || undefined, lastName: str(fd, "lastName") || undefined, company: str(fd, "company") || undefined, domain: str(fd, "domain") || undefined, title: str(fd, "title") || undefined, tags: list(str(fd, "tags")) }], "manual"), "Contact saved.");
}

export async function contactsBulk(pid: string, fd: FormData) {
  const ids = fd.getAll("ids").map(String);
  const op = str(fd, "op");
  if (!ids.length) done(pid, "/outreach/contacts", "Select contacts first.", "error");
  return guard(pid, op === "campaign" ? `/outreach/campaigns/${str(fd, "campaignId")}` : "/outreach/contacts", async ({ session }) => {
    const c = await import("@/lib/outreach/contacts");
    if (op === "verify") return `Verified: ${Object.entries(await c.verifyContacts(session.workspaceId, ids)).map(([k, v]) => `${v} ${k}`).join(", ")}.`;
    if (op === "enrich") return `Found ${(await c.enrichContacts(session.workspaceId, ids)).found} verified emails.`;
    if (op === "delete") {
      await c.deleteContacts(session.workspaceId, ids);
      return `Deleted ${ids.length}.`;
    }
    if (op === "campaign") {
      const r = await (await import("@/lib/outreach/campaigns")).addRecipients(str(fd, "campaignId"), ids);
      return `Drafting ${r.added} emails.`;
    }
    return "";
  }, (m) => m);
}

export async function leadsFind(pid: string, fd: FormData) {
  return guard(pid, "/outreach/contacts", async ({ session }) => {
    const { findPerson } = await import("@/lib/outreach/leads");
    const credits = await import("@/lib/credits");
    const { CREDIT_COSTS } = await import("@/lib/plans");
    await credits.ensure(session.workspaceId, CREDIT_COSTS.lead_verified_email);
    const lead = await findPerson({ name: str(fd, "name"), company: str(fd, "company") || undefined, domain: str(fd, "domain") || undefined });
    if (!lead) return "No match found. Nothing was charged.";
    await (await import("@/lib/outreach/contacts")).upsertContacts(session.workspaceId, [{ email: lead.email, firstName: lead.firstName, lastName: lead.lastName, company: lead.company, domain: lead.domain, title: lead.title, linkedinUrl: lead.linkedinUrl, phone: lead.phone, location: lead.location }], "lookup");
    if (lead.email && lead.emailStatus === "valid") await credits.charge(session.workspaceId, CREDIT_COSTS.lead_verified_email, `Lead: ${str(fd, "name")}`, undefined, "lead_verified_email");
    return lead.email ? `Found ${lead.email} (${lead.emailStatus}). Saved to contacts.` : "Found the person but no email address. Saved without one.";
  }, (m) => m);
}

export async function leadsSearch(pid: string, fd: FormData) {
  return guard(pid, "/outreach/contacts", async ({ session }) => {
    const { searchLeads } = await import("@/lib/outreach/leads");
    const leads = await searchLeads({ domains: list(str(fd, "domains")), titles: list(str(fd, "titles")), limit: Number(str(fd, "limit")) || 25 });
    const withEmail = leads.filter((l) => l.email);
    const verified = withEmail.filter((l) => l.emailStatus === "valid");
    const credits = await import("@/lib/credits");
    const { CREDIT_COSTS } = await import("@/lib/plans");
    await credits.ensure(session.workspaceId, verified.length * CREDIT_COSTS.lead_verified_email);
    const r = await (await import("@/lib/outreach/contacts")).upsertContacts(session.workspaceId, withEmail.map((l) => ({ email: l.email, firstName: l.firstName, lastName: l.lastName, company: l.company, domain: l.domain, title: l.title, linkedinUrl: l.linkedinUrl, phone: l.phone, location: l.location, tags: list(str(fd, "tags")) })), "lead_search");
    if (verified.length) await credits.charge(session.workspaceId, verified.length * CREDIT_COSTS.lead_verified_email, `${verified.length} leads with verified email`, undefined, "lead_verified_email");
    return `${leads.length} people found, ${r.added} added (${verified.length} verified emails).`;
  }, (m) => m);
}

export async function inboxSettings(pid: string, inboxId: string, fd: FormData) {
  return guard(pid, "/outreach/inboxes", async ({ session }) => {
    await (await import("@/lib/outreach/campaigns")).assertCanUseInboxes(session.workspaceId, session, [inboxId]);
    const db = await getDb();
    await db
      .update(s.inboxes)
      .set({ fromName: str(fd, "fromName") || null, sendAs: str(fd, "sendAs") || null, dailyCap: Math.max(1, Math.min(500, Number(str(fd, "dailyCap")) || 50)), windowStart: str(fd, "windowStart") || "09:00", windowEnd: str(fd, "windowEnd") || "17:00", timezone: str(fd, "timezone") || "UTC", sendDays: fd.getAll("days").map(Number), signature: str(fd, "signature") || null, status: (str(fd, "status") || "active") as "active" })
      .where(and(eq(s.inboxes.id, inboxId), eq(s.inboxes.workspaceId, session.workspaceId)));
  }, "Inbox saved.");
}

export async function inboxRemove(pid: string, inboxId: string) {
  return guard(pid, "/outreach/inboxes", async ({ session }) => {
    await (await import("@/lib/outreach/campaigns")).assertCanUseInboxes(session.workspaceId, session, [inboxId]);
    const db = await getDb();
    await db.delete(s.inboxes).where(and(eq(s.inboxes.id, inboxId), eq(s.inboxes.workspaceId, session.workspaceId)));
  }, "Inbox removed.");
}

export async function campaignCreate(pid: string, fd: FormData) {
  return guard(pid, (cid: string) => `/outreach/campaigns/${cid}`, async ({ session }) => {
    const out = await import("@/lib/outreach/campaigns");
    await out.assertCanUseInboxes(session.workspaceId, session, fd.getAll("inboxIds").map(String));
    return out.createCampaign(pid, {
      name: str(fd, "name") || "Campaign",
      goal: str(fd, "goal"),
      actionId: str(fd, "actionId") || null,
      subjectTemplate: str(fd, "subject") || undefined,
      bodyTemplate: str(fd, "body") || undefined,
      voiceSample: str(fd, "voice") || undefined,
      followUpDays: Number(str(fd, "followUpDays")) || null,
      inboxIds: fd.getAll("inboxIds").map(String),
    });
  });
}

async function ownCampaign(pid: string, cid: string) {
  const db = await getDb();
  const [c] = await db.select().from(s.campaigns).where(and(eq(s.campaigns.id, cid), eq(s.campaigns.projectId, pid)));
  if (!c) throw new Error("No such campaign.");
  return c;
}

export async function campaignUpdate(pid: string, cid: string, fd: FormData) {
  return guard(pid, `/outreach/campaigns/${cid}`, async ({ session }) => {
    const c = await ownCampaign(pid, cid);
    const out = await import("@/lib/outreach/campaigns");
    // Inboxes this person cannot use show as locked and stay as they were
    const boxes = await out.inboxesFor(session.workspaceId, session);
    const locked = new Set(boxes.filter((b) => !b.usable).map((b) => b.id));
    const picked = fd.getAll("inboxIds").map(String).filter((x) => !locked.has(x));
    const inboxIds = [...new Set([...picked, ...c.inboxIds.filter((x) => locked.has(x))])];
    const db = await getDb();
    await db.update(s.campaigns).set({ goal: str(fd, "goal"), subjectTemplate: str(fd, "subject") || null, bodyTemplate: str(fd, "body") || null, voiceSample: str(fd, "voice") || null, followUpDays: Number(str(fd, "followUpDays")) || null, inboxIds }).where(eq(s.campaigns.id, cid));
  }, "Campaign saved.");
}

export async function campaignApprove(pid: string, cid: string, fd: FormData) {
  return guard(pid, `/outreach/campaigns/${cid}`, async ({ session }) => {
    await ownCampaign(pid, cid);
    const ids = fd.getAll("ids").map(String);
    return (await import("@/lib/outreach/campaigns")).approve(cid, ids.length ? ids : "all", session);
  }, (r) => `${r.approved} approved and scheduled${r.skipped ? `, ${r.skipped} skipped after verification` : ""}.`);
}

export async function campaignStatus(pid: string, cid: string, status: "active" | "paused" | "done") {
  return guard(pid, `/outreach/campaigns/${cid}`, async () => {
    await ownCampaign(pid, cid);
    await (await import("@/lib/outreach/campaigns")).setCampaignStatus(cid, status);
  });
}

export async function messageEdit(pid: string, cid: string, mid: string, fd: FormData) {
  return guard(pid, `/outreach/campaigns/${cid}`, async () => {
    await ownCampaign(pid, cid);
    await (await import("@/lib/outreach/campaigns")).editMessage(mid, { subject: str(fd, "subject"), body: str(fd, "body"), cc: str(fd, "cc") || null, bcc: str(fd, "bcc") || null });
  }, "Draft saved.");
}

export async function inboxSyncNow(pid: string, inboxId: string) {
  return guard(pid, "/outreach/inbox", async ({ session }) => {
    const db = await getDb();
    const [b] = await db.select().from(s.inboxes).where(and(eq(s.inboxes.id, inboxId), eq(s.inboxes.workspaceId, session.workspaceId)));
    if (!b) throw new Error("No such inbox.");
    await (await import("@/lib/outreach/campaigns")).syncInbox(b.id);
  }, "Inbox synced.");
}
