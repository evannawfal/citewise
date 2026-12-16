import { pgTable, text, integer, boolean, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";
import { ts, createdAt } from "./columns";
import { workspaces } from "./access";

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
    // Model chosen per engine. An engine missing here uses the server default,
    // so changing that default reaches every project that never chose.
    engineModels: jsonb("engine_models").$type<Partial<Record<PlatformId, string>>>().notNull().default({}),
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
