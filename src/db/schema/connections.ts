import { pgTable, text, integer, boolean, jsonb, real, index } from "drizzle-orm/pg-core";
import { ts, createdAt, secretText } from "./columns";
import { apiKeys, workspaces } from "./access";
import { projects } from "./projects";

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
