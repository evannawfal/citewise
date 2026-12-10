import { pgTable, text, integer, boolean, jsonb, real, index, uniqueIndex } from "drizzle-orm/pg-core";
import { ts, createdAt } from "./columns";
import { workspaces } from "./access";
import { projects } from "./projects";
import { googleConnections } from "./connections";

// ---------------------------------------------------------------------------
// Outreach: contacts, sending inboxes, campaigns, messages and the inbox
// ---------------------------------------------------------------------------

export type EmailStatus = "unknown" | "valid" | "risky" | "invalid" | "catch_all";

export const contacts = pgTable(
  "contacts",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    company: text("company"),
    domain: text("domain"),
    title: text("title"),
    linkedinUrl: text("linkedin_url"),
    phone: text("phone"),
    location: text("location"),
    timezone: text("timezone"),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    notes: text("notes"),
    source: text("source").$type<"csv" | "manual" | "lookup" | "lead_search" | "action" | "reply">().notNull(),
    emailStatus: text("email_status").$type<EmailStatus>().notNull().default("unknown"),
    verifiedAt: ts("verified_at"),
    enrichment: jsonb("enrichment").$type<Record<string, unknown>>().notNull().default({}),
    unsubscribedAt: ts("unsubscribed_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("contacts_ws_email").on(t.workspaceId, t.email), index("contacts_ws").on(t.workspaceId, t.createdAt)],
);

export const inboxes = pgTable("inboxes", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  connectionId: text("connection_id").notNull().references(() => googleConnections.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  fromName: text("from_name"),
  sendAs: text("send_as"),
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  // Workspace accounts start higher than consumer Gmail; both ramp up
  provider: text("provider").$type<"gmail" | "workspace">().notNull(),
  dailyCap: integer("daily_cap").notNull(),
  warmupStartedAt: ts("warmup_started_at").notNull().defaultNow(),
  windowStart: text("window_start").notNull().default("09:00"),
  windowEnd: text("window_end").notNull().default("17:00"),
  timezone: text("timezone").notNull().default("America/Vancouver"),
  sendDays: jsonb("send_days").$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
  signature: text("signature"),
  status: text("status").$type<"active" | "paused" | "error">().notNull().default("active"),
  lastSyncAt: ts("last_sync_at"),
  createdAt: createdAt(),
});

export const campaigns = pgTable("campaigns", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  goal: text("goal").notNull(),
  actionId: text("action_id"),
  subjectTemplate: text("subject_template"),
  bodyTemplate: text("body_template"),
  voiceSample: text("voice_sample"),
  followUpDays: integer("follow_up_days"),
  followUpTemplate: text("follow_up_template"),
  inboxIds: jsonb("inbox_ids").$type<string[]>().notNull().default([]),
  status: text("status").$type<"draft" | "active" | "paused" | "done">().notNull().default("draft"),
  createdAt: createdAt(),
});

export type OutreachStatus = "drafting" | "draft" | "approved" | "scheduled" | "sent" | "failed" | "replied" | "bounced" | "skipped";

export const outreachMessages = pgTable(
  "outreach_messages",
  {
    id: text("id").primaryKey(),
    campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    contactId: text("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
    inboxId: text("inbox_id"),
    step: integer("step").notNull().default(1),
    subject: text("subject").notNull().default(""),
    body: text("body").notNull().default(""),
    cc: text("cc"),
    bcc: text("bcc"),
    status: text("status").$type<OutreachStatus>().notNull(),
    skipReason: text("skip_reason"),
    scheduledAt: ts("scheduled_at"),
    sentAt: ts("sent_at"),
    gmailMessageId: text("gmail_message_id"),
    gmailThreadId: text("gmail_thread_id"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("outreach_campaign").on(t.campaignId, t.status), index("outreach_due").on(t.status, t.scheduledAt)],
);

export const inboxThreads = pgTable(
  "inbox_threads",
  {
    id: text("id").primaryKey(),
    inboxId: text("inbox_id").notNull().references(() => inboxes.id, { onDelete: "cascade" }),
    gmailThreadId: text("gmail_thread_id").notNull(),
    subject: text("subject").notNull(),
    contactId: text("contact_id"),
    campaignId: text("campaign_id"),
    lastMessageAt: ts("last_message_at").notNull(),
    unread: boolean("unread").notNull().default(true),
    hasReply: boolean("has_reply").notNull().default(false),
  },
  (t) => [uniqueIndex("inbox_threads_gmail").on(t.inboxId, t.gmailThreadId)],
);

export const inboxMessages = pgTable(
  "inbox_messages",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id").notNull().references(() => inboxThreads.id, { onDelete: "cascade" }),
    gmailMessageId: text("gmail_message_id").notNull(),
    direction: text("direction").$type<"in" | "out">().notNull(),
    fromAddr: text("from_addr").notNull(),
    toAddr: text("to_addr").notNull(),
    sentAt: ts("sent_at").notNull(),
    snippet: text("snippet"),
    bodyText: text("body_text"),
  },
  (t) => [uniqueIndex("inbox_messages_gmail").on(t.threadId, t.gmailMessageId)],
);

// ---------------------------------------------------------------------------
// Social monitoring
// ---------------------------------------------------------------------------

export type SocialPlatform = "reddit" | "hackernews" | "youtube" | "x" | "linkedin" | "tiktok" | "instagram" | "facebook";

export const socialMonitors = pgTable("social_monitors", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  terms: jsonb("terms").$type<string[]>().notNull(),
  excludeTerms: jsonb("exclude_terms").$type<string[]>().notNull().default([]),
  platforms: jsonb("platforms").$type<SocialPlatform[]>().notNull(),
  status: text("status").$type<"active" | "paused">().notNull().default("active"),
  lastRunAt: ts("last_run_at"),
  lastError: text("last_error"),
  createdAt: createdAt(),
});

export const socialPosts = pgTable(
  "social_posts",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    monitorId: text("monitor_id").references(() => socialMonitors.id, { onDelete: "set null" }),
    platform: text("platform").$type<SocialPlatform>().notNull(),
    externalId: text("external_id").notNull(),
    url: text("url").notNull(),
    author: text("author"),
    authorUrl: text("author_url"),
    community: text("community"),
    title: text("title"),
    text: text("text"),
    publishedAt: ts("published_at"),
    engagement: jsonb("engagement").$type<{ score?: number; comments?: number; likes?: number; views?: number; shares?: number }>().notNull().default({}),
    matchedTerms: jsonb("matched_terms").$type<string[]>().notNull().default([]),
    mentionsBrand: boolean("mentions_brand").notNull().default(false),
    mentionsCompetitors: jsonb("mentions_competitors").$type<string[]>().notNull().default([]),
    sentiment: text("sentiment").$type<"positive" | "neutral" | "negative">(),
    intent: text("intent").$type<"asking_for_recommendation" | "complaint" | "comparison" | "discussion" | "other">(),
    relevance: real("relevance"),
    status: text("status").$type<"new" | "replied" | "ignored">().notNull().default("new"),
    replyDraft: text("reply_draft"),
    citedByAi: integer("cited_by_ai").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("social_posts_unique").on(t.projectId, t.platform, t.externalId), index("social_posts_project").on(t.projectId, t.publishedAt)],
);
