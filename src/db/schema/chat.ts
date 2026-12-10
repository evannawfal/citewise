import { pgTable, text, integer, boolean, jsonb, index } from "drizzle-orm/pg-core";
import { ts, createdAt } from "./columns";
import { workspaces } from "./access";
import { projects } from "./projects";
import type { ActionKind } from "./plan";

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
