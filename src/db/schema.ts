import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  real,
  index,
  uniqueIndex,
  primaryKey,
  customType,
} from "drizzle-orm/pg-core";
import { decryptSecret, encryptSecret } from "../lib/secrets";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();

// Vendor tokens and signing secrets: AES-GCM on the way in, decrypted on
// the way out, so a copy of the database alone does not hand them over.
const secretText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (v) => encryptSecret(v),
  fromDriver: (v) => decryptSecret(v),
});

// ---------------------------------------------------------------------------
// Access control (NF02). Every customer table carries workspace_id or
// project_id; all reads go through src/lib/data/* which applies the filter.
// ---------------------------------------------------------------------------

export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  plan: jsonb("plan").$type<PlanConfig>().notNull(),
  trialEndsAt: ts("trial_ends_at"),
  // Billing state mirrors the Stripe subscription ("trialing" before checkout)
  billingStatus: text("billing_status").$type<BillingStatus>().notNull().default("trialing"),
  lapseCause: text("lapse_cause").$type<"trial_ended" | "plan_ended" | "payment_failed">(),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  accessUntil: ts("access_until"),
  creditsResetAt: ts("credits_reset_at"),
  createdAt: createdAt(),
});

export type BillingStatus = "trialing" | "active" | "lapsed";

export type PlanConfig = {
  promptCap: number;
  cadence: Cadence;
  platforms: PlatformId[];
  monthlyCredits: number;
  claudeAddon: boolean;
};

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name"),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  "memberships",
  {
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<"owner" | "admin" | "member">().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
});

export const apiKeys = pgTable("api_keys", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  hash: text("hash").notNull().unique(),
  lastUsedAt: ts("last_used_at"),
  revokedAt: ts("revoked_at"),
  // "oauth" keys are issued to MCP clients that signed in; they expire and
  // are refreshed through the token endpoint
  kind: text("kind").$type<"key" | "oauth" | "agent_connect">().notNull().default("key"),
  expiresAt: ts("expires_at"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Project, brand and market setup (F01-F05)
// ---------------------------------------------------------------------------

export type PlatformId =
  | "chatgpt"
  | "gemini"
  | "perplexity"
  | "google_ai_mode"
  | "google_ai_overview"
  | "copilot"
  | "claude"
  | "demo";

export type Cadence = "weekly" | "every_other_day" | "daily" | "manual";

export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    domain: text("domain").notNull(),
    locale: text("locale").notNull().default("en-US"),
    market: text("market").notNull().default("United States"),
    description: text("description"),
    platforms: jsonb("platforms").$type<PlatformId[]>().notNull(),
    cadence: text("cadence").$type<Cadence>().notNull().default("weekly"),
    repetitions: integer("repetitions").notNull().default(1),
    isDemo: boolean("is_demo").notNull().default(false),
    setupState: text("setup_state").$type<"setup" | "active" | "paused" | "stuck">().notNull().default("setup"),
    setupReason: text("setup_reason"),
    focus: text("focus"),
    lastScanAt: ts("last_scan_at"),
    nextScanAt: ts("next_scan_at"),
    archivedAt: ts("archived_at"),
    createdAt: createdAt(),
  },
  (t) => [index("projects_ws").on(t.workspaceId)],
);

export type BrandFact = { label: string; value: string };
export type NotConfusedWith = { name: string; domain?: string; source: "user" | "research" };

export const brands = pgTable("brands", {
  projectId: text("project_id").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  version: integer("version").notNull().default(1),
  name: text("name").notNull(),
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  products: jsonb("products").$type<string[]>().notNull().default([]),
  exclusions: jsonb("exclusions").$type<string[]>().notNull().default([]),
  notConfusedWith: jsonb("not_confused_with").$type<NotConfusedWith[]>().notNull().default([]),
  positioning: text("positioning"),
  audience: text("audience"),
  tone: text("tone"),
  contentStyle: text("content_style"),
  facts: jsonb("facts").$type<BrandFact[]>().notNull().default([]),
  excludedTopics: jsonb("excluded_topics").$type<string[]>().notNull().default([]),
  // The plain product category a buyer would search for ("invoicing software").
  // Category prompts are written from this alone, never from the homepage.
  category: text("category"),
  competitorsPinnedAt: ts("competitors_pinned_at"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const competitors = pgTable(
  "competitors",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    domain: text("domain"),
    aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
    status: text("status").$type<"tracked" | "excluded" | "suggested">().notNull(),
    seenCount: integer("seen_count").notNull().default(0),
    source: text("source").$type<"user" | "onboarding" | "answers">().notNull().default("user"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("competitors_project_name").on(t.projectId, t.name)],
);

// ---------------------------------------------------------------------------
// Prompt library (F06, F07). Editing wording creates a new prompt_version so
// stored answers stay tied to the text that produced them (NF07).
// ---------------------------------------------------------------------------

export type Persona = "discoverer" | "buyer" | "evaluator" | "competitor" | "branded";
export type Intent = "comparison" | "alternatives" | "use_case" | "purchase" | "awareness";
// niche: written from the company's own site and positioning. category: the
// broad questions anyone shopping the category asks, written without it.
export type PromptScope = "niche" | "category";

export const prompts = pgTable(
  "prompts",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    topic: text("topic").notNull().default("General"),
    persona: text("persona").$type<Persona>().notNull().default("discoverer"),
    intent: text("intent").$type<Intent>().notNull().default("awareness"),
    status: text("status").$type<"active" | "paused" | "archived">().notNull().default("active"),
    scored: boolean("scored").notNull().default(true),
    unscoredReason: text("unscored_reason"),
    currentVersionId: text("current_version_id"),
    source: text("source").$type<"user" | "suggested" | "research">().notNull().default("user"),
    scope: text("scope").$type<PromptScope>().notNull().default("niche"),
    // Monthly searches for the prompt's head term, used to weight category scores
    demandKeyword: text("demand_keyword"),
    demand: integer("demand"),
    demandSource: text("demand_source").$type<"dataforseo" | "search_console">(),
    demandAt: ts("demand_at"),
    createdAt: createdAt(),
  },
  (t) => [index("prompts_project").on(t.projectId)],
);

export const promptVersions = pgTable("prompt_versions", {
  id: text("id").primaryKey(),
  promptId: text("prompt_id").notNull().references(() => prompts.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  text: text("text").notNull(),
  createdAt: createdAt(),
});

export const promptSuggestions = pgTable("prompt_suggestions", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  topic: text("topic").notNull(),
  persona: text("persona").$type<Persona>().notNull(),
  intent: text("intent").$type<Intent>().notNull(),
  reason: text("reason"),
  scope: text("scope").$type<PromptScope>().notNull().default("niche"),
  keyword: text("keyword"),
  status: text("status").$type<"pending" | "accepted" | "dismissed">().notNull().default("pending"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Scans. A visibility run freezes prompt versions, platforms and settings (F08).
// ---------------------------------------------------------------------------

export type RunSettings = {
  repetitions: number;
  models: Partial<Record<PlatformId, string>>;
  analyzerVersion: string;
  locale: string;
};

export const visibilityRuns = pgTable(
  "visibility_runs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    trigger: text("trigger").$type<"manual" | "schedule" | "api" | "onboarding">().notNull(),
    status: text("status").$type<"queued" | "running" | "complete" | "partial" | "failed">().notNull(),
    platforms: jsonb("platforms").$type<PlatformId[]>().notNull(),
    promptVersionIds: jsonb("prompt_version_ids").$type<string[]>().notNull(),
    settings: jsonb("settings").$type<RunSettings>().notNull(),
    expectedTotal: integer("expected_total").notNull(),
    costUsd: real("cost_usd").notNull().default(0),
    error: text("error"),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
    createdAt: createdAt(),
  },
  (t) => [index("runs_project").on(t.projectId, t.createdAt)],
);

export type AnswerStatus = "queued" | "running" | "succeeded" | "succeeded_no_citations" | "failed";

// Answers are written once and never edited (NF01, NF07). Status moves from
// queued to a final state exactly once, when the provider call finishes.
export const answers = pgTable(
  "answers",
  {
    id: text("id").primaryKey(),
    runId: text("run_id").notNull().references(() => visibilityRuns.id, { onDelete: "cascade" }),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    promptId: text("prompt_id").notNull().references(() => prompts.id, { onDelete: "cascade" }),
    promptVersionId: text("prompt_version_id").notNull().references(() => promptVersions.id),
    platform: text("platform").$type<PlatformId>().notNull(),
    repetition: integer("repetition").notNull().default(1),
    status: text("status").$type<AnswerStatus>().notNull(),
    text: text("text"),
    raw: jsonb("raw"),
    searchPerformed: boolean("search_performed"),
    model: text("model"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    latencyMs: integer("latency_ms"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costUsd: real("cost_usd"),
    analyzedVersion: text("analyzed_version"),
    observedAt: ts("observed_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("answers_project_observed").on(t.projectId, t.observedAt),
    index("answers_run").on(t.runId),
    index("answers_prompt").on(t.promptId),
  ],
);

// ---------------------------------------------------------------------------
// Derived rows. Everything below carries analyzer_version and can be deleted
// and rebuilt from stored answers at no API cost (section 4.3).
// ---------------------------------------------------------------------------

export type Stance = "recommended" | "neutral" | "negative";

export const mentions = pgTable(
  "mentions",
  {
    id: text("id").primaryKey(),
    answerId: text("answer_id").notNull().references(() => answers.id, { onDelete: "cascade" }),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    // "brand" for the tracked company, otherwise a competitors.id
    companyKey: text("company_key").notNull(),
    companyName: text("company_name").notNull(),
    isBrand: boolean("is_brand").notNull(),
    matchedText: text("matched_text").notNull(),
    charStart: integer("char_start").notNull(),
    charEnd: integer("char_end").notNull(),
    order: integer("order").notNull(),
    listRank: integer("list_rank"),
    stance: text("stance").$type<Stance>().notNull(),
    stanceReason: text("stance_reason"),
    method: text("method").$type<"rule" | "model">().notNull(),
    reviewerStance: text("reviewer_stance").$type<Stance | "not_a_mention">(),
    reviewedAt: ts("reviewed_at"),
    analyzerVersion: text("analyzer_version").notNull(),
  },
  (t) => [index("mentions_answer").on(t.answerId), index("mentions_project").on(t.projectId, t.companyKey)],
);

// Companies an answer names that are not tracked. They get no stance label,
// but they take places in the ranking, so a brand is never first only
// because the company ahead of it is not on the tracked list.
export const otherMentions = pgTable(
  "other_mentions",
  {
    id: text("id").primaryKey(),
    answerId: text("answer_id").notNull().references(() => answers.id, { onDelete: "cascade" }),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    competitorId: text("competitor_id").notNull().references(() => competitors.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    charStart: integer("char_start"),
    listRank: integer("list_rank"),
    analyzerVersion: text("analyzer_version").notNull(),
  },
  (t) => [index("other_mentions_answer").on(t.answerId), index("other_mentions_project").on(t.projectId, t.competitorId)],
);

export type SourceType = "owned" | "competitor" | "review" | "community" | "docs" | "editorial" | "social" | "marketplace" | "other";

export const citations = pgTable(
  "citations",
  {
    id: text("id").primaryKey(),
    answerId: text("answer_id").notNull().references(() => answers.id, { onDelete: "cascade" }),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    normalizedUrl: text("normalized_url").notNull(),
    domain: text("domain").notNull(),
    title: text("title"),
    position: integer("position").notNull(),
    charStart: integer("char_start"),
    charEnd: integer("char_end"),
    sourceType: text("source_type").$type<SourceType>().notNull(),
    competitorId: text("competitor_id"),
    analyzerVersion: text("analyzer_version").notNull(),
  },
  (t) => [index("citations_answer").on(t.answerId), index("citations_project_domain").on(t.projectId, t.domain)],
);

export const accuracyFlags = pgTable(
  "accuracy_flags",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    answerId: text("answer_id").notNull().references(() => answers.id, { onDelete: "cascade" }),
    category: text("category").$type<"pricing" | "features" | "availability" | "positioning" | "other">().notNull(),
    claim: text("claim").notNull(),
    expected: text("expected"),
    explanation: text("explanation"),
    confidence: real("confidence").notNull(),
    status: text("status").$type<"open" | "confirmed" | "dismissed">().notNull().default("open"),
    analyzerVersion: text("analyzer_version").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("accuracy_project").on(t.projectId)],
);

// ---------------------------------------------------------------------------
// Owned and cited pages (F22) and the technical audit (F29)
// ---------------------------------------------------------------------------

export type PageCheck = { id: string; label: string; status: "fine" | "fix" | "unknown"; detail: string };

export const pages = pgTable(
  "pages",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    owned: boolean("owned").notNull(),
    discoveredVia: text("discovered_via").$type<"sitemap" | "crawl" | "citation" | "action">().notNull(),
    title: text("title"),
    httpStatus: integer("http_status"),
    wordCount: integer("word_count"),
    rawTextChars: integer("raw_text_chars"),
    canonical: text("canonical"),
    indexable: boolean("indexable"),
    schemaTypes: jsonb("schema_types").$type<string[]>(),
    headings: jsonb("headings").$type<string[]>(),
    summary: text("summary"),
    checks: jsonb("checks").$type<PageCheck[]>(),
    fetchedAt: ts("fetched_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pages_project_url").on(t.projectId, t.url)],
);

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
  source: text("source").$type<"jam" | "agent" | "user">().notNull(),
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
// Notifications, webhooks, credits, jobs
// ---------------------------------------------------------------------------

export type NotificationCategory = "action_required" | "error" | "status_update" | "insight" | "completion";

export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: text("project_id"),
    category: text("category").$type<NotificationCategory>().notNull(),
    eventType: text("event_type").notNull(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    href: text("href"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_ws").on(t.workspaceId, t.createdAt)],
);

export const webhooks = pgTable("webhooks", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"custom" | "slack">().notNull().default("custom"),
  name: text("name").notNull(),
  url: text("url").notNull(),
  signingSecret: secretText("signing_secret").notNull(),
  categories: jsonb("categories").$type<NotificationCategory[]>().notNull(),
  enabled: boolean("enabled").notNull().default(true),
  lastStatus: integer("last_status"),
  lastDeliveredAt: ts("last_delivered_at"),
  createdAt: createdAt(),
});

export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    kind: text("kind").$type<"allowance" | "charge" | "refund" | "hold" | "release" | "topup" | "expire">().notNull(),
    // Plan credits reset each cycle; purchased credits never expire.
    // Charges draw from the allowance first.
    bucket: text("bucket").$type<"allowance" | "purchased">().notNull().default("allowance"),
    operation: text("operation"),
    description: text("description").notNull(),
    refId: text("ref_id"),
    createdAt: createdAt(),
  },
  (t) => [index("credit_ws").on(t.workspaceId, t.createdAt)],
);

// Every analysis-model call (labels, research, drafts, Ask) with its tokens
// and cost, so spend is visible next to answer-collection cost.
export const llmUsage = pgTable(
  "llm_usage",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id"),
    purpose: text("purpose").notNull(),
    // Set for chat agent steps, so a conversation's cost can be read back
    threadId: text("thread_id"),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull(),
    costUsd: real("cost_usd"),
    createdAt: createdAt(),
  },
  (t) => [index("llm_usage_project").on(t.projectId, t.createdAt)],
);

// Model labels for an answer, kept so re-analysis after a brand or
// competitor change reuses them instead of paying for new ones.
export const analysisCache = pgTable("analysis_cache", {
  answerId: text("answer_id").primaryKey().references(() => answers.id, { onDelete: "cascade" }),
  result: jsonb("result").notNull(),
  createdAt: createdAt(),
});

// One row per worker kind. On serverless hosts only the holder of the lease
// drains the job queue, so concurrency limits stay global.
export const workerLeases = pgTable("worker_leases", {
  name: text("name").primaryKey(),
  holder: text("holder").notNull(),
  expiresAt: ts("expires_at").notNull(),
});

export const jobs = pgTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    queue: text("queue").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status").$type<"queued" | "running" | "done" | "failed">().notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(4),
    runAfter: ts("run_after").notNull().defaultNow(),
    lockedAt: ts("locked_at"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("jobs_pick").on(t.status, t.queue, t.runAfter)],
);

// ---------------------------------------------------------------------------
// Teams: invite links and email invites (revocable)
// ---------------------------------------------------------------------------

export type Role = "owner" | "admin" | "member";

export const invites = pgTable(
  "invites",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    email: text("email"),
    role: text("role").$type<Role>().notNull().default("member"),
    createdBy: text("created_by").notNull(),
    uses: integer("uses").notNull().default(0),
    expiresAt: ts("expires_at"),
    revokedAt: ts("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("invites_ws").on(t.workspaceId)],
);

// ---------------------------------------------------------------------------
// Notification rules (one per member and category) and the outbox that
// implements batching windows and quiet hours
// ---------------------------------------------------------------------------

export type Channel = "chat" | "email" | "slack" | "discord" | "telegram" | "whatsapp" | "custom_webhook";

export const notificationRules = pgTable(
  "notification_rules",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    category: text("category").$type<NotificationCategory>().notNull(),
    channels: jsonb("channels").$type<Channel[]>().notNull(),
    isActive: boolean("is_active").notNull().default(true),
    batchingEnabled: boolean("batching_enabled").notNull().default(false),
    batchWindowMinutes: integer("batch_window_minutes").notNull().default(60),
    quietHoursStart: text("quiet_hours_start"),
    quietHoursEnd: text("quiet_hours_end"),
    quietHoursTimezone: text("quiet_hours_timezone").notNull().default("UTC"),
  },
  (t) => [uniqueIndex("notification_rules_unique").on(t.workspaceId, t.userId, t.category)],
);

export const notificationOutbox = pgTable(
  "notification_outbox",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    notificationId: text("notification_id").notNull().references(() => notifications.id, { onDelete: "cascade" }),
    sendAfter: ts("send_after").notNull(),
    sentAt: ts("sent_at"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("outbox_due").on(t.sentAt, t.sendAfter)],
);

// A person's link to a messaging app: notifications go there and they can
// talk to the agent from it. Linked by sending a one-time code to the bot.
export const channelConnections = pgTable(
  "channel_connections",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    channel: text("channel").$type<Exclude<Channel, "chat" | "custom_webhook">>().notNull(),
    externalId: text("external_id"),
    label: text("label"),
    config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
    linkCode: text("link_code"),
    status: text("status").$type<"pending" | "linked">().notNull().default("pending"),
    createdAt: createdAt(),
  },
  (t) => [index("channel_conn_ext").on(t.channel, t.externalId)],
);

// ---------------------------------------------------------------------------
// Chat agent: threads run as background jobs, one step at a time, so a reply
// survives navigation and can be stopped between tool calls
// ---------------------------------------------------------------------------

export type ChatAttachment =
  | { kind: "chart"; title: string; chartType: "bar" | "line"; data: Record<string, string | number>[]; xKey: string; series: string[] }
  | { kind: "file"; fileId: string; name: string; mime: string }
  | { kind: "action"; actionId: string; title: string }
  | { kind: "suggestion"; actionKind: ActionKind; title: string; why: string; addedActionId?: string }
  | { kind: "evidence"; answers: { label: string; answerId: string }[] }
  | { kind: "approval"; approvalId: string; toolName: string; summary: string };

export const chatThreads = pgTable(
  "chat_threads",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    userId: text("user_id").notNull(),
    title: text("title").notNull(),
    source: text("source").$type<"web" | "slack" | "discord" | "telegram" | "whatsapp" | "email" | "action" | "workflow" | "api">().notNull().default("web"),
    status: text("status").$type<"idle" | "running" | "stopping" | "failed">().notNull().default("idle"),
    // Where to send the reply when the thread started in a messaging app
    replyTo: jsonb("reply_to").$type<{ channel: string; externalId: string; meta?: Record<string, string> } | null>(),
    actionId: text("action_id"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("chat_threads_ws").on(t.workspaceId, t.updatedAt)],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id").notNull().references(() => chatThreads.id, { onDelete: "cascade" }),
    role: text("role").$type<"user" | "assistant" | "tool">().notNull(),
    content: text("content").notNull().default(""),
    toolName: text("tool_name"),
    toolInput: jsonb("tool_input"),
    toolCallId: text("tool_call_id"),
    isError: boolean("is_error").notNull().default(false),
    attachments: jsonb("attachments").$type<ChatAttachment[]>().notNull().default([]),
    credits: integer("credits").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("chat_messages_thread").on(t.threadId, t.createdAt)],
);

export const chatFiles = pgTable("chat_files", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  threadId: text("thread_id").references(() => chatThreads.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  content: text("content").notNull(),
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
// Prompt suggestion runs (mined from answers, search queries and threads)
// ---------------------------------------------------------------------------

export const promptSuggestionRuns = pgTable("prompt_suggestion_runs", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  status: text("status").$type<"queued" | "running" | "done" | "failed">().notNull(),
  requested: integer("requested").notNull(),
  added: integer("added").notNull().default(0),
  sources: jsonb("sources").$type<Record<string, number>>().notNull().default({}),
  reason: text("reason"),
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Agent connect (a device-style flow for agents without an account) and
// OAuth 2.1 for MCP clients (dynamic registration and PKCE)
// ---------------------------------------------------------------------------

export const agentConnectSessions = pgTable("agent_connect_sessions", {
  id: text("id").primaryKey(),
  userCode: text("user_code").notNull().unique(),
  pollTokenHash: text("poll_token_hash").notNull().unique(),
  onboarding: jsonb("onboarding").$type<Record<string, unknown>>().notNull(),
  status: text("status").$type<"pending" | "approved" | "consumed" | "denied" | "expired">().notNull().default("pending"),
  workspaceId: text("workspace_id"),
  userId: text("user_id"),
  projectId: text("project_id"),
  // Held only between approval and the agent's next poll
  pendingKey: secretText("pending_key"),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
});

export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  createdAt: createdAt(),
});

export const oauthCodes = pgTable("oauth_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  workspaceId: text("workspace_id").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  scope: text("scope"),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});

export const oauthRefreshTokens = pgTable("oauth_refresh_tokens", {
  hash: text("hash").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  apiKeyId: text("api_key_id").notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
});

// ---------------------------------------------------------------------------
// Google connections (Gmail sending, Search Console) and Search Console data
// ---------------------------------------------------------------------------

export const googleConnections = pgTable("google_connections", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  purpose: text("purpose").$type<"gmail" | "search_console">().notNull(),
  email: text("email").notNull(),
  scopes: text("scopes").notNull(),
  refreshToken: secretText("refresh_token").notNull(),
  accessToken: secretText("access_token"),
  accessExpiresAt: ts("access_expires_at"),
  status: text("status").$type<"ok" | "revoked" | "error">().notNull().default("ok"),
  statusMessage: text("status_message"),
  createdAt: createdAt(),
});

export const searchConsoleSites = pgTable("search_console_sites", {
  projectId: text("project_id").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  connectionId: text("connection_id").notNull().references(() => googleConnections.id, { onDelete: "cascade" }),
  siteUrl: text("site_url").notNull(),
  lastSyncAt: ts("last_sync_at"),
  syncError: text("sync_error"),
});

export const searchQueries = pgTable(
  "search_queries",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    page: text("page"),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    periodStart: text("period_start").notNull(),
    periodEnd: text("period_end").notNull(),
    isQuestion: boolean("is_question").notNull().default(false),
    promptId: text("prompt_id"),
  },
  (t) => [index("search_queries_project").on(t.projectId, t.impressions)],
);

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

// ---------------------------------------------------------------------------
// Workflows: a chain of steps with checkpoints, schedules and approvals
// ---------------------------------------------------------------------------

export type WorkflowStep = { id: string; type: string; label?: string; config: Record<string, unknown> };
export type WorkflowSchedule = { kind: "manual" } | { kind: "daily"; time: string } | { kind: "weekly"; time: string; weekday: number } | { kind: "once"; at: string };
export type StepResult = {
  stepId: string;
  status: "pending" | "running" | "succeeded" | "failed" | "skipped" | "waiting";
  output?: Record<string, unknown>;
  summary?: string;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
  attempts?: number;
};

export const workflows = pgTable("workflows", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  recipe: text("recipe"),
  description: text("description"),
  steps: jsonb("steps").$type<WorkflowStep[]>().notNull(),
  schedule: jsonb("schedule").$type<WorkflowSchedule>().notNull(),
  timezone: text("timezone").notNull().default("UTC"),
  approvalMode: text("approval_mode").$type<"every_run" | "first_run" | "never" | "notify">().notNull().default("first_run"),
  status: text("status").$type<"active" | "paused">().notNull().default("active"),
  nextRunAt: ts("next_run_at"),
  lastRunAt: ts("last_run_at"),
  runCount: integer("run_count").notNull().default(0),
  createdAt: createdAt(),
});

export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: text("id").primaryKey(),
    workflowId: text("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
    projectId: text("project_id").notNull(),
    trigger: text("trigger").$type<"manual" | "schedule" | "api" | "chat">().notNull(),
    status: text("status").$type<"queued" | "running" | "waiting_approval" | "waiting" | "succeeded" | "failed" | "cancelled">().notNull(),
    stepIndex: integer("step_index").notNull().default(0),
    results: jsonb("results").$type<StepResult[]>().notNull().default([]),
    context: jsonb("context").$type<Record<string, unknown>>().notNull().default({}),
    approvedBy: text("approved_by"),
    error: text("error"),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
    createdAt: createdAt(),
  },
  (t) => [index("workflow_runs_wf").on(t.workflowId, t.createdAt)],
);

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

// ---------------------------------------------------------------------------
// Shared limits: request counters and idempotency keys live in Postgres so
// they hold across every server instance
// ---------------------------------------------------------------------------

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: integer("window_start").notNull(),
  count: integer("count").notNull(),
});

export const idempotencyKeys = pgTable("idempotency_keys", {
  key: text("key").primaryKey(),
  fingerprint: text("fingerprint").notNull(),
  status: integer("status").notNull().default(0),
  body: jsonb("body"),
  inFlight: boolean("in_flight").notNull().default(true),
  createdAt: createdAt(),
});

// A tool call the chat agent wanted to make that sends, publishes, deletes
// or spends. It runs only after a person approves it in the app.
export const chatApprovals = pgTable(
  "chat_approvals",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id").notNull().references(() => chatThreads.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    summary: text("summary").notNull(),
    status: text("status").$type<"pending" | "approved" | "declined" | "done" | "failed">().notNull().default("pending"),
    decidedBy: text("decided_by"),
    decidedAt: ts("decided_at"),
    result: text("result"),
    createdAt: createdAt(),
  },
  (t) => [index("chat_approvals_thread").on(t.threadId, t.createdAt)],
);

// Background labelling sent through the providers' batch APIs at half the
// price. Items wait here until the next tick submits them; results come
// back within hours and are applied the same way a direct call would be.
export const llmBatches = pgTable("llm_batches", {
  id: text("id").primaryKey(),
  provider: text("provider").$type<"openai" | "anthropic">().notNull(),
  providerBatchId: text("provider_batch_id").notNull(),
  purpose: text("purpose").$type<"answer_labels" | "social_labels">().notNull(),
  model: text("model").notNull(),
  status: text("status").$type<"submitted" | "done" | "failed">().notNull().default("submitted"),
  itemCount: integer("item_count").notNull(),
  error: text("error"),
  createdAt: createdAt(),
  finishedAt: ts("finished_at"),
});

export const llmBatchItems = pgTable(
  "llm_batch_items",
  {
    id: text("id").primaryKey(),
    purpose: text("purpose").$type<"answer_labels" | "social_labels">().notNull(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    // The answer for answer labels; for social labels the post ids are in payload
    refId: text("ref_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    batchId: text("batch_id"),
    createdAt: createdAt(),
  },
  (t) => [index("llm_batch_items_open").on(t.batchId, t.purpose)],
);
