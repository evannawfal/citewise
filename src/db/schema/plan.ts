import { pgTable, text, integer, boolean, jsonb, real, index, uniqueIndex } from "drizzle-orm/pg-core";
import { ts, createdAt, secretText } from "./columns";
import { projects } from "./projects";

// ---------------------------------------------------------------------------
// Research and the Plan (F25-F28, F31)
// ---------------------------------------------------------------------------

export type TechnicalCheck = { id: string; label: string; status: "fine" | "fix" | "unknown"; detail: string; url?: string };

export type ResearchAgent = "new_pages" | "page_edits" | "technical" | "outreach" | "community";

export type ResearchReport = {
  answersRead: number;
  actionsProposed: number;
  technical: TechnicalCheck[];
  topics: { topic: string; brandRate: number; leader: string | null; leaderRate: number; answers: number }[];
  notes: string[];
  // One entry per research agent: what it looked at and what it found
  agents?: { id: ResearchAgent; label: string; findings: number; categories: Record<string, number>; notes: string[] }[];
};

export const researchRuns = pgTable("research_runs", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  status: text("status").$type<"queued" | "running" | "succeeded" | "failed">().notNull(),
  trigger: text("trigger").$type<"first_scan" | "manual" | "api">().notNull(),
  creditsHeld: integer("credits_held").notNull().default(0),
  report: jsonb("report").$type<ResearchReport>(),
  stage: text("stage"),
  error: text("error"),
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
  createdAt: createdAt(),
});

export type ActionKind = "new_page" | "page_edit" | "technical" | "outreach" | "community";
export type ActionProblem =
  | "list_absent"
  | "list_low_rank"
  | "wrong_claim"
  | "page_read_rival_won"
  | "missing_page"
  | "technical_defect"
  | "engine_gap"
  | "community_absent"
  | "unclear_positioning"
  | "other";
export type ActionStatus = "suggested" | "in_progress" | "sent" | "done" | "verified" | "unverified" | "dismissed" | "superseded";

export type ActionEvidence = { answerIds: string[]; citationIds: string[]; urls: string[] };

export const actions = pgTable(
  "actions",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    researchRunId: text("research_run_id"),
    fingerprint: text("fingerprint").notNull(),
    kind: text("kind").$type<ActionKind>().notNull(),
    problem: text("problem").$type<ActionProblem>().notNull(),
    title: text("title").notNull(),
    why: text("why").notNull(),
    details: jsonb("details").$type<string[]>().notNull().default([]),
    impact: text("impact").$type<"high" | "medium" | "low">().notNull(),
    effort: text("effort").$type<"small" | "medium" | "large">().notNull().default("medium"),
    score: real("score").notNull(),
    rank: integer("rank").notNull(),
    rankOverride: integer("rank_override"),
    targetUrl: text("target_url"),
    topic: text("topic"),
    status: text("status").$type<ActionStatus>().notNull().default("suggested"),
    promptIds: jsonb("prompt_ids").$type<string[]>().notNull().default([]),
    evidence: jsonb("evidence").$type<ActionEvidence>().notNull(),
    draft: text("draft"),
    owner: text("owner"),
    completionToken: text("completion_token").notNull(),
    doneUrl: text("done_url"),
    doneAt: ts("done_at"),
    checkNote: text("check_note"),
    // Research agent that proposed it: new_pages, page_edits, technical, outreach, community
    agent: text("agent"),
    // Opportunity claims: a lease so the pipeline and an outside agent never
    // write the same page at once
    claimKind: text("claim_kind").$type<"pipeline" | "agent">(),
    claimedBy: text("claimed_by"),
    claimExpiresAt: ts("claim_expires_at"),
    creationFailure: jsonb("creation_failure").$type<{ code: string; message: string; at: string } | null>(),
    threadState: text("thread_state").$type<"open" | "answered" | "closed">(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("actions_project").on(t.projectId, t.status), uniqueIndex("actions_fingerprint").on(t.projectId, t.fingerprint)],
);

export const actionEvents = pgTable(
  "action_events",
  {
    id: text("id").primaryKey(),
    actionId: text("action_id").notNull().references(() => actions.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    actor: text("actor").notNull(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("action_events_action").on(t.actionId)],
);

// ---------------------------------------------------------------------------
// Content (new_page drafts), revisions and code changes (F32-F34)
// ---------------------------------------------------------------------------

export const content = pgTable("content", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  actionId: text("action_id").references(() => actions.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  slug: text("slug").notNull(),
  state: text("state").$type<"writing" | "draft" | "published" | "discarded" | "failed">().notNull(),
  currentRevisionId: text("current_revision_id"),
  publishedUrl: text("published_url"),
  prUrl: text("pr_url"),
  error: text("error"),
  discardedAt: ts("discarded_at"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export type RevisionFinding = { check: string; code: string; severity: "blocking" | "advisory"; message: string; quote?: string };

export type ArticlePlan = { title: string; angle: string; audience: string; outline: { heading: string; points: string[] }[]; sources: string[]; claimsToCheck: string[] };

export const contentRevisions = pgTable("content_revisions", {
  id: text("id").primaryKey(),
  contentId: text("content_id").notNull().references(() => content.id, { onDelete: "cascade" }),
  source: text("source").$type<"vayl" | "agent" | "user">().notNull(),
  instruction: text("instruction"),
  plan: jsonb("plan").$type<ArticlePlan>(),
  frontmatter: jsonb("frontmatter").$type<Record<string, string>>().notNull().default({}),
  bodyMarkdown: text("body_markdown").notNull(),
  basisRevisionId: text("basis_revision_id"),
  findings: jsonb("findings").$type<RevisionFinding[]>().notNull().default([]),
  sources: jsonb("sources").$type<{ url: string; title?: string }[]>().notNull().default([]),
  jsonLd: jsonb("json_ld").$type<Record<string, unknown>[]>().notNull().default([]),
  createdAt: createdAt(),
});

export type DiffHunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: { kind: "context" | "add" | "remove"; text: string }[] };

export const siteChanges = pgTable("site_changes", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  actionId: text("action_id").references(() => actions.id, { onDelete: "set null" }),
  contentId: text("content_id"),
  status: text("status").$type<"preparing" | "proposed" | "opening" | "in_review" | "merged" | "closed" | "failed" | "discarded">().notNull(),
  repository: text("repository"),
  baseBranch: text("base_branch"),
  branch: text("branch"),
  filePath: text("file_path"),
  createsFile: boolean("creates_file").notNull().default(false),
  summary: text("summary"),
  hunks: jsonb("hunks").$type<DiffHunk[]>().notNull().default([]),
  newContent: text("new_content"),
  prUrl: text("pr_url"),
  prNumber: integer("pr_number"),
  failureMessage: text("failure_message"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const destinations = pgTable("destinations", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  platform: text("platform").$type<"github" | "markdown" | "webflow">().notNull(),
  displayName: text("display_name"),
  autoPublish: boolean("auto_publish").notNull().default(false),
  publishCadence: text("publish_cadence").$type<"daily" | "weekly">(),
  nextAutoPublishAt: ts("next_auto_publish_at"),
  // Webflow: siteId, collectionId and field slugs
  config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
  owner: text("owner"),
  repo: text("repo"),
  baseBranch: text("base_branch"),
  contentRoot: text("content_root"),
  publicRoutePattern: text("public_route_pattern"),
  token: secretText("token"),
  format: text("format").$type<"md" | "mdx">().default("md"),
  status: text("status").$type<"connected" | "error" | "unchecked">().notNull().default("unchecked"),
  statusMessage: text("status_message"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Content delivery: scheduled and automatic publishing, and where it landed
// ---------------------------------------------------------------------------

export const deliveries = pgTable(
  "deliveries",
  {
    id: text("id").primaryKey(),
    contentId: text("content_id").notNull().references(() => content.id, { onDelete: "cascade" }),
    destinationId: text("destination_id").notNull().references(() => destinations.id, { onDelete: "cascade" }),
    automatic: boolean("automatic").notNull().default(false),
    state: text("state").$type<"scheduled" | "in_review" | "live" | "failed" | "cancelled">().notNull(),
    deliverAt: ts("deliver_at").notNull(),
    attemptedAt: ts("attempted_at"),
    cancelledAt: ts("cancelled_at"),
    failureMessage: text("failure_message"),
    prUrl: text("pr_url"),
    prNumber: integer("pr_number"),
    itemUrl: text("item_url"),
    publicationId: text("publication_id"),
    createdAt: createdAt(),
  },
  (t) => [index("deliveries_due").on(t.state, t.deliverAt)],
);

export const publications = pgTable("publications", {
  id: text("id").primaryKey(),
  contentId: text("content_id").notNull().references(() => content.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  publishedAt: ts("published_at").notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// UGC slideshows: short carousel scripts for TikTok and Instagram
// ---------------------------------------------------------------------------

export type Slide = { heading: string; body?: string };

export const slideshows = pgTable("slideshows", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  topic: text("topic").notNull(),
  hook: text("hook").notNull(),
  caption: text("caption"),
  hashtags: jsonb("hashtags").$type<string[]>().notNull().default([]),
  slides: jsonb("slides").$type<Slide[]>().notNull(),
  style: text("style").$type<"light" | "dark" | "accent">().notNull().default("light"),
  createdAt: createdAt(),
});
