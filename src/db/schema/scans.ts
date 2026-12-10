import { pgTable, text, integer, boolean, jsonb, real, index, uniqueIndex } from "drizzle-orm/pg-core";
import { ts, createdAt } from "./columns";
import { type PlatformId, competitors, projects, promptVersions, prompts } from "./projects";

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
