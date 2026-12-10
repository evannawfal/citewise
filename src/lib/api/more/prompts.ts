import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { promptAnalytics } from "@/lib/metrics";
import { addPrompts, archiveTopic, promptCap } from "@/lib/services/prompts";
import { listAnswers } from "@/lib/data/answers";
import { project, type Op } from "../common";
import { ownPrompt } from "./shared";

// Prompts and API keys.

export const PROMPTS_OPS: Op[] = [
  // ------------------------------------------------------------------ prompts
  {
    name: "get_prompt",
    method: "GET",
    path: "/prompts/{promptId}",
    description: "One prompt with its current wording, status and whether it is scored.",
    input: z.object({ promptId: z.string() }),
    run: async (ctx, i) => {
      const r = await ownPrompt(ctx, i.promptId as string);
      return { ...r.pr, text: r.text, version: r.version };
    },
  },
  {
    name: "edit_prompts_bulk",
    method: "PUT",
    path: "/prompts",
    description: "Reword many prompts at once. Each reword is a new version; old answers stay with the old wording.",
    write: true,
    input: z.object({ prompts: z.array(z.object({ promptId: z.string(), text: z.string().min(3).max(500) })).min(1).max(100) }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const { editPrompt } = await import("@/lib/services/prompts");
      const results = [];
      for (const x of i.prompts as { promptId: string; text: string }[]) results.push(await editPrompt(p.id, x.promptId, x.text));
      return { results };
    },
  },
  {
    name: "replace_prompt",
    method: "POST",
    path: "/prompts/{promptId}/replacements",
    description: "Replace a prompt with a new one in the same topic, resetting its history (the old prompt is archived).",
    write: true,
    input: z.object({ promptId: z.string(), text: z.string().min(3).max(500) }),
    run: async (ctx, i) => {
      const r = await ownPrompt(ctx, i.promptId as string);
      const db = await getDb();
      await db.update(s.prompts).set({ status: "archived" }).where(eq(s.prompts.id, r.pr.id));
      const [added] = await addPrompts(r.p.id, [{ text: i.text as string, topic: r.pr.topic, persona: r.pr.persona, intent: r.pr.intent }]);
      return { replaced: r.pr.id, ...added };
    },
  },
  {
    name: "list_prompt_answers",
    method: "GET",
    path: "/prompts/{promptId}/answers",
    description: "Stored answers to one prompt, newest first.",
    input: z.object({ promptId: z.string(), rangeDays: z.coerce.number().optional(), page: z.coerce.number().optional() }),
    run: async (ctx, i) => {
      const r = await ownPrompt(ctx, i.promptId as string);
      const res = await listAnswers(r.p.id, { prompt: r.pr.id, range: (i.rangeDays as number) ?? 90, page: i.page as number });
      return { answers: res.rows, total: res.total, page: res.page };
    },
  },
  {
    name: "list_prompt_topics",
    method: "GET",
    path: "/prompts/topics",
    description: "Live prompts grouped by topic.",
    input: z.object({}),
    run: async (ctx) => {
      const rows = await promptAnalytics((await project(ctx)).id, { rangeDays: 30 });
      const topics = new Map<string, { topic: string; prompts: number; active: number }>();
      for (const r of rows) {
        const t = topics.get(r.topic) ?? { topic: r.topic, prompts: 0, active: 0 };
        t.prompts++;
        if (r.status === "active") t.active++;
        topics.set(r.topic, t);
      }
      return { topics: [...topics.values()] };
    },
  },
  {
    name: "remove_prompt_topic",
    method: "DELETE",
    path: "/prompts/topics/{topic}",
    description: "Stop tracking every prompt in a topic. History is kept.",
    write: true,
    input: z.object({ topic: z.string() }),
    run: async (ctx, i) => ({ archived: await archiveTopic((await project(ctx)).id, i.topic as string) }),
  },
  {
    name: "suggest_prompts",
    method: "POST",
    path: "/prompts/suggestions",
    description: "Start researching new prompts from Search Console questions, People Also Ask, recommendation threads and the company. Suggestions wait for approval; poll get_prompt_suggestion.",
    write: true,
    input: z.object({ count: z.number().int().min(1).max(50).default(10) }),
    run: async (ctx, i) => {
      const { startSuggestions } = await import("@/lib/services/suggestions");
      return { suggestionId: await startSuggestions((await project(ctx)).id, i.count as number) };
    },
  },
  {
    name: "get_prompt_suggestion",
    method: "GET",
    path: "/prompts/suggestions",
    description: "Progress of the latest suggestion run, and the suggestions waiting for approval.",
    input: z.object({}),
    run: async (ctx) => {
      const p = await project(ctx);
      const db = await getDb();
      const [run] = await db.select().from(s.promptSuggestionRuns).where(eq(s.promptSuggestionRuns.projectId, p.id)).orderBy(desc(s.promptSuggestionRuns.createdAt)).limit(1);
      const pending = await db.select().from(s.promptSuggestions).where(and(eq(s.promptSuggestions.projectId, p.id), eq(s.promptSuggestions.status, "pending")));
      return { suggestion: run ?? null, pending };
    },
  },
  {
    name: "cancel_prompt_suggestion",
    method: "DELETE",
    path: "/prompts/suggestions",
    description: "Cancel a running suggestion run.",
    write: true,
    input: z.object({}),
    run: async (ctx) => {
      const { cancelSuggestions } = await import("@/lib/services/suggestions");
      await cancelSuggestions((await project(ctx)).id);
      return { cancelled: true };
    },
  },
  {
    name: "accept_prompt_suggestions",
    method: "POST",
    path: "/prompts/suggestions/acceptances",
    description: "Track suggested prompts (by suggestion id). Only approved prompts are tracked.",
    write: true,
    input: z.object({ suggestionIds: z.array(z.string()).min(1).max(100) }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const db = await getDb();
      const rows = await db.select().from(s.promptSuggestions).where(and(eq(s.promptSuggestions.projectId, p.id), inArray(s.promptSuggestions.id, i.suggestionIds as string[]), eq(s.promptSuggestions.status, "pending")));
      const results = await addPrompts(p.id, rows.map((r) => ({ text: r.text, topic: r.topic, persona: r.persona, intent: r.intent, source: "suggested" as const })));
      await db.update(s.promptSuggestions).set({ status: "accepted" }).where(inArray(s.promptSuggestions.id, rows.map((r) => r.id)));
      return { results, cap: await promptCap(p.id) };
    },
  },

  // ----------------------------------------------------------------- api keys
  {
    name: "list_api_keys",
    method: "GET",
    path: "/api-keys",
    description: "API keys and agent connections in this workspace (never the secrets).",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      const keys = await db.select().from(s.apiKeys).where(and(eq(s.apiKeys.workspaceId, ctx.auth.workspaceId), isNull(s.apiKeys.revokedAt))).orderBy(desc(s.apiKeys.createdAt));
      return { keys: keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, kind: k.kind, lastUsedAt: k.lastUsedAt, expiresAt: k.expiresAt, createdAt: k.createdAt })) };
    },
  },
  {
    name: "create_api_key",
    method: "POST",
    path: "/api-keys",
    description: "Create an API key. Refused when called with an API key; create keys in Developer settings.",
    write: true,
    sessionOnly: true,
    input: z.object({ name: z.string().min(1).max(80) }),
    run: async (ctx, i) => {
      const { issueApiKey } = await import("@/lib/auth");
      return { key: await issueApiKey(ctx.auth.workspaceId, ctx.auth.userId, i.name as string) };
    },
  },
  {
    name: "revoke_api_key",
    method: "DELETE",
    path: "/api-keys/{keyId}",
    description: "Revoke an API key or an agent connection.",
    write: true,
    input: z.object({ keyId: z.string() }),
    run: async (ctx, i) => {
      const db = await getDb();
      await db.update(s.apiKeys).set({ revokedAt: new Date() }).where(and(eq(s.apiKeys.id, i.keyId as string), eq(s.apiKeys.workspaceId, ctx.auth.workspaceId)));
      return { revoked: true };
    },
  },
];
