import { pgTable, text, integer, boolean, jsonb, real, index, uniqueIndex } from "drizzle-orm/pg-core";
import { ts, createdAt, secretText } from "./columns";
import { users, workspaces } from "./access";
import { projects } from "./projects";
import { answers } from "./scans";
import { chatThreads } from "./chat";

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
