import { pgTable, text, integer, jsonb, index, primaryKey } from "drizzle-orm/pg-core";
import { ts, createdAt } from "./columns";
import type { Cadence, PlatformId } from "./projects";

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

// People asking to use Vayl. Approving one lets that address sign in.
export const accessRequests = pgTable(
  "access_requests",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    website: text("website").notNull(),
    note: text("note"),
    status: text("status").$type<"pending" | "approved" | "declined">().notNull().default("pending"),
    decidedBy: text("decided_by"),
    decidedAt: ts("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("access_requests_status").on(t.status, t.createdAt)],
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
