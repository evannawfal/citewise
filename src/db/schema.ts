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
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();

// ---------------------------------------------------------------------------
// Access control (NF02). Every customer table carries workspace_id or
// project_id; all reads go through src/lib/data/* which applies the filter.
// ---------------------------------------------------------------------------

export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  plan: jsonb("plan").$type<PlanConfig>().notNull(),
  trialEndsAt: ts("trial_ends_at"),
  createdAt: createdAt(),
});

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

export type ResearchReport = {
  answersRead: number;
  actionsProposed: number;
  technical: TechnicalCheck[];
  topics: { topic: string; brandRate: number; leader: string | null; leaderRate: number; answers: number }[];
  notes: string[];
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
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export type ArticlePlan = { title: string; angle: string; audience: string; outline: { heading: string; points: string[] }[]; sources: string[]; claimsToCheck: string[] };

export const contentRevisions = pgTable("content_revisions", {
  id: text("id").primaryKey(),
  contentId: text("content_id").notNull().references(() => content.id, { onDelete: "cascade" }),
  source: text("source").$type<"jam" | "agent" | "user">().notNull(),
  instruction: text("instruction"),
  plan: jsonb("plan").$type<ArticlePlan>(),
  frontmatter: jsonb("frontmatter").$type<Record<string, string>>().notNull().default({}),
  bodyMarkdown: text("body_markdown").notNull(),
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
  platform: text("platform").$type<"github" | "markdown">().notNull(),
  owner: text("owner"),
  repo: text("repo"),
  baseBranch: text("base_branch"),
  contentRoot: text("content_root"),
  publicRoutePattern: text("public_route_pattern"),
  token: text("token"),
  format: text("format").$type<"md" | "mdx">().default("md"),
  status: text("status").$type<"connected" | "error" | "unchecked">().notNull().default("unchecked"),
  statusMessage: text("status_message"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Ask, notifications, webhooks, credits, jobs
// ---------------------------------------------------------------------------

export const askMessages = pgTable("ask_messages", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  userId: text("user_id"),
  role: text("role").$type<"user" | "assistant">().notNull(),
  content: text("content").notNull(),
  sources: jsonb("sources").$type<{ answerId?: string; url?: string; label: string }[]>().notNull().default([]),
  suggestedAction: jsonb("suggested_action").$type<{ kind: ActionKind; title: string; why: string } | null>(),
  createdAt: createdAt(),
});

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
  signingSecret: text("signing_secret").notNull(),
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
    kind: text("kind").$type<"allowance" | "charge" | "refund" | "hold" | "topup">().notNull(),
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
