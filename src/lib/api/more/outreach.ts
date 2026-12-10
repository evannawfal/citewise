import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { project, type Op } from "../common";
import { ownCampaign } from "./shared";

// Outreach: contacts, inboxes, campaigns and messages.

export const OUTREACH_OPS: Op[] = [
  // ----------------------------------------------------------------- outreach
  {
    name: "list_contacts",
    method: "GET",
    path: "/contacts",
    description: "Contacts in this workspace. Filter with q (name, email, company, title), tag or status (valid, risky, invalid, catch_all, unknown).",
    input: z.object({ q: z.string().optional(), tag: z.string().optional(), status: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) }),
    run: async (ctx, i) => (await import("@/lib/outreach/contacts")).listContacts(ctx.auth.workspaceId, i as never),
  },
  {
    name: "add_contacts",
    method: "POST",
    path: "/contacts",
    description: "Add or update contacts (matched by email).",
    write: true,
    input: z.object({ contacts: z.array(z.object({ email: z.string().email().optional(), firstName: z.string().optional(), lastName: z.string().optional(), company: z.string().optional(), domain: z.string().optional(), title: z.string().optional(), linkedinUrl: z.string().optional(), tags: z.array(z.string()).optional(), notes: z.string().optional() })).min(1).max(500) }),
    run: async (ctx, i) => (await import("@/lib/outreach/contacts")).upsertContacts(ctx.auth.workspaceId, i.contacts as never, "manual"),
  },
  {
    name: "import_contacts_csv",
    method: "POST",
    path: "/contacts/imports",
    description: "Import contacts from CSV text. Headers like email, first name, last name, company, website, title, linkedin are recognized.",
    write: true,
    input: z.object({ csv: z.string().max(5_000_000), tags: z.array(z.string()).optional() }),
    run: async (ctx, i) => (await import("@/lib/outreach/contacts")).importCsv(ctx.auth.workspaceId, i.csv as string, (i.tags as string[]) ?? []),
  },
  {
    name: "find_person",
    method: "POST",
    path: "/leads/lookups",
    description: "Find one person's work email, title and LinkedIn from their name and company or domain. 10 credits when a verified email is found. Set save to add them to contacts.",
    write: true,
    cost: "10 credits per verified email",
    input: z.object({ name: z.string(), company: z.string().optional(), domain: z.string().optional(), save: z.boolean().default(false) }),
    run: async (ctx, i) => {
      const { findPerson } = await import("@/lib/outreach/leads");
      const credits = await import("@/lib/credits");
      const { CREDIT_COSTS } = await import("@/lib/plans");
      await credits.ensure(ctx.auth.workspaceId, CREDIT_COSTS.lead_verified_email);
      const lead = await findPerson({ name: i.name as string, company: i.company as string, domain: i.domain as string });
      if (lead?.email && lead.emailStatus === "valid") await credits.charge(ctx.auth.workspaceId, lead.phone ? CREDIT_COSTS.lead_verified_mobile : CREDIT_COSTS.lead_verified_email, `Lead: ${i.name}`, undefined, "lead_verified_email");
      if (lead && i.save) await (await import("@/lib/outreach/contacts")).upsertContacts(ctx.auth.workspaceId, [{ ...lead, emailStatus: undefined } as never], "lookup");
      return { lead };
    },
  },
  {
    name: "search_leads",
    method: "POST",
    path: "/leads/searches",
    description: "Bulk lead search: people at given company domains, filtered by job titles or seniority. Searching is free; save charges 10 credits per lead with a verified email.",
    write: true,
    input: z.object({ domains: z.array(z.string()).max(25).optional(), titles: z.array(z.string()).max(10).optional(), seniority: z.array(z.string()).optional(), limit: z.number().int().min(1).max(100).default(25), save: z.boolean().default(false), tags: z.array(z.string()).optional() }),
    run: async (ctx, i) => {
      const { searchLeads } = await import("@/lib/outreach/leads");
      const leads = await searchLeads(i as never);
      if (i.save) {
        const credits = await import("@/lib/credits");
        const { CREDIT_COSTS } = await import("@/lib/plans");
        const verified = leads.filter((l) => l.email && l.emailStatus === "valid");
        await credits.ensure(ctx.auth.workspaceId, verified.length * CREDIT_COSTS.lead_verified_email);
        await (await import("@/lib/outreach/contacts")).upsertContacts(ctx.auth.workspaceId, leads.filter((l) => l.email).map((l) => ({ email: l.email, firstName: l.firstName, lastName: l.lastName, company: l.company, domain: l.domain, title: l.title, linkedinUrl: l.linkedinUrl, phone: l.phone, location: l.location, tags: (i.tags as string[]) ?? [] })) as never, "lead_search");
        if (verified.length) await credits.charge(ctx.auth.workspaceId, verified.length * CREDIT_COSTS.lead_verified_email, `${verified.length} leads with verified email`, undefined, "lead_verified_email");
      }
      return { leads, saved: !!i.save };
    },
  },
  {
    name: "verify_contacts",
    method: "POST",
    path: "/contacts/verifications",
    description: "Verify contacts' email addresses. Invalid addresses are never emailed.",
    write: true,
    input: z.object({ contactIds: z.array(z.string()).min(1).max(200) }),
    run: async (ctx, i) => ({ results: await (await import("@/lib/outreach/contacts")).verifyContacts(ctx.auth.workspaceId, i.contactIds as string[]) }),
  },
  {
    name: "list_inboxes",
    method: "GET",
    path: "/inboxes",
    description: "Connected sending inboxes with their warm-up capacity today, send window and timezone.",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      const { dailyCapacity } = await import("@/lib/outreach/campaigns");
      const rows = await db.select().from(s.inboxes).where(eq(s.inboxes.workspaceId, ctx.auth.workspaceId));
      return { inboxes: rows.map((b) => ({ id: b.id, email: b.email, sendAs: b.sendAs, aliases: b.aliases, provider: b.provider, capacityToday: dailyCapacity(b), window: `${b.windowStart}-${b.windowEnd} ${b.timezone}`, status: b.status })) };
    },
  },
  {
    name: "list_campaigns",
    method: "GET",
    path: "/campaigns",
    description: "Outreach campaigns with message counts by status.",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      const { campaignStats } = await import("@/lib/outreach/campaigns");
      const rows = await db.select().from(s.campaigns).where(eq(s.campaigns.projectId, (await project(ctx)).id)).orderBy(desc(s.campaigns.createdAt));
      return { campaigns: await Promise.all(rows.map(async (c) => ({ ...c, counts: await campaignStats(c.id) }))) };
    },
  },
  {
    name: "create_campaign",
    method: "POST",
    path: "/campaigns",
    description: "Create an outreach campaign: goal, optional subject/body template with {{first_name}} {{company}}, a voice sample to match, follow-up after N days, and sending inboxes. Optionally tie it to an outreach action.",
    write: true,
    input: z.object({ name: z.string(), goal: z.string(), actionId: z.string().optional(), subjectTemplate: z.string().optional(), bodyTemplate: z.string().optional(), voiceSample: z.string().optional(), followUpDays: z.number().int().min(1).max(30).optional(), followUpTemplate: z.string().optional(), inboxIds: z.array(z.string()).optional() }),
    run: async (ctx, i) => {
      const out = await import("@/lib/outreach/campaigns");
      await out.assertCanUseInboxes(ctx.auth.workspaceId, ctx.auth, (i.inboxIds as string[] | undefined) ?? []);
      return { campaignId: await out.createCampaign((await project(ctx)).id, i as never) };
    },
  },
  {
    name: "add_campaign_recipients",
    method: "POST",
    path: "/campaigns/{campaignId}/recipients",
    description: "Add contacts to a campaign. Each gets a personalized draft (2 credits) that waits for approval. Nothing is sent yet.",
    write: true,
    cost: "2 credits per draft",
    input: z.object({ campaignId: z.string(), contactIds: z.array(z.string()).min(1).max(500) }),
    run: async (ctx, i) => {
      await ownCampaign(ctx, i.campaignId as string);
      return (await import("@/lib/outreach/campaigns")).addRecipients(i.campaignId as string, i.contactIds as string[]);
    },
  },
  {
    name: "list_campaign_messages",
    method: "GET",
    path: "/campaigns/{campaignId}/messages",
    description: "Drafts, scheduled and sent messages in a campaign.",
    input: z.object({ campaignId: z.string(), status: z.string().optional() }),
    run: async (ctx, i) => {
      await ownCampaign(ctx, i.campaignId as string);
      const db = await getDb();
      const rows = await db.select({ m: s.outreachMessages, email: s.contacts.email, name: s.contacts.firstName, company: s.contacts.company }).from(s.outreachMessages).innerJoin(s.contacts, eq(s.contacts.id, s.outreachMessages.contactId)).where(and(eq(s.outreachMessages.campaignId, i.campaignId as string), i.status ? eq(s.outreachMessages.status, i.status as "draft") : undefined)).orderBy(asc(s.outreachMessages.createdAt));
      return { messages: rows.map((r) => ({ ...r.m, to: r.email, firstName: r.name, company: r.company })) };
    },
  },
  {
    name: "approve_campaign_messages",
    method: "POST",
    path: "/campaigns/{campaignId}/approvals",
    description: "Approve drafts for sending (messageIds, or all: true). Addresses are verified first; sends are spread across inboxes within their windows and warm-up limits. Sending is free.",
    write: true,
    input: z.object({ campaignId: z.string(), messageIds: z.array(z.string()).optional(), all: z.boolean().optional() }),
    run: async (ctx, i) => {
      await ownCampaign(ctx, i.campaignId as string);
      return (await import("@/lib/outreach/campaigns")).approve(i.campaignId as string, i.all ? "all" : ((i.messageIds as string[]) ?? []), ctx.auth);
    },
  },
];
