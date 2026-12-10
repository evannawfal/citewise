import { pgTable, text, integer, jsonb, index } from "drizzle-orm/pg-core";
import { ts, createdAt } from "./columns";
import { projects } from "./projects";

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
