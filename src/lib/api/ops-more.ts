import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import type { NotificationCategory } from "@/db/schema";
import { overview, promptAnalytics, sourcesAnalytics } from "@/lib/metrics";
import { addPrompts, archiveTopic, promptCap } from "@/lib/services/prompts";
import { setCompetitor } from "@/lib/services/projects";
import { listAnswers } from "@/lib/data/answers";
import * as ex from "@/lib/actions/execute";
import * as opp from "@/lib/content/opportunities";
import * as dlv from "@/lib/content/delivery";
import { ApiError, project, ownAction, page, Range, Paging, type Ctx, type Op } from "./common";

const CATEGORY = z.enum(["action_required", "error", "status_update", "insight", "completion"]);
const CHANNEL = z.enum(["chat", "email", "slack", "discord", "telegram", "whatsapp"]);
const actor = (ctx: Ctx) => `api:${ctx.auth.userId}`;

async function ownContent(ctx: Ctx, contentId: string) {
  const p = await project(ctx);
  const db = await getDb();
  const [c] = await db.select().from(s.content).where(and(eq(s.content.id, contentId), eq(s.content.projectId, p.id)));
  if (!c) throw new ApiError(404, "not_found", "No such content");
  return { p, c };
}

async function ownPrompt(ctx: Ctx, promptId: string) {
  const p = await project(ctx);
  const db = await getDb();
  const [row] = await db.select({ pr: s.prompts, text: s.promptVersions.text, version: s.promptVersions.version }).from(s.prompts).leftJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(and(eq(s.prompts.id, promptId), eq(s.prompts.projectId, p.id)));
  if (!row) throw new ApiError(404, "not_found", "No such prompt");
  return { p, ...row };
}

export const MORE_OPS: Op[] = [
  // ---------------------------------------------------------------- analytics
  {
    name: "list_analytics_metrics",
    method: "GET",
    path: "/analytics/metrics",
    description: "Flattened metric rows for spreadsheets and dashboards. family: visibility, competitors, citations, sources, platforms or topics. Every rate has num and den.",
    input: z.object({ family: z.enum(["visibility", "competitors", "citations", "sources", "platforms", "topics"]), rangeDays: Range, platform: z.string().optional() }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const f = { rangeDays: i.rangeDays as number, platform: i.platform as string | undefined };
      if (i.family === "sources") {
        const src = await sourcesAnalytics(p.id, f);
        return { family: i.family, rows: src };
      }
      const ov = await overview(p.id, f);
      const rows =
        i.family === "visibility" || i.family === "competitors"
          ? ov.leaderboard.map((l) => ({ name: l.name, isBrand: l.isBrand, tracked: l.tracked, rank: l.rank, visibility: l.visibility, recommendation: l.tracked ? l.recommendation : null, citationShare: l.tracked ? l.citationShare : null, prominence: l.prominence, averagePosition: l.averagePosition }))
          : i.family === "citations"
            ? [{ name: ov.brandName, citationShare: ov.brand.citationShare }]
            : i.family === "platforms"
              ? ov.providerBreakdown.map((x) => ({ platform: x.platform, visibility: x.visibility, citationShare: x.citationShare, prominence: x.prominence, averagePosition: x.averagePosition, answers: x.answerCount, failed: x.failed, status: x.status }))
              : ov.topicRankings.flatMap((t) => t.ranked.map((r) => ({ topic: t.topic, name: r.name, isBrand: r.isBrand, tracked: r.tracked, visibility: r.visibility, topicRank: t.ranked.indexOf(r) + 1 })));
      return { family: i.family, window: ov.window, rows };
    },
  },
  {
    name: "list_keywords",
    method: "GET",
    path: "/keywords",
    description: "Keyword and topic visibility: each topic's AI visibility next to its Search Console demand (clicks, impressions, position) when Search Console is connected.",
    input: z.object({ rangeDays: Range }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const db = await getDb();
      const ov = await overview(p.id, { rangeDays: i.rangeDays as number });
      const q = await db.select({ query: s.searchQueries.query, clicks: s.searchQueries.clicks, impressions: s.searchQueries.impressions, position: s.searchQueries.position, topic: s.prompts.topic }).from(s.searchQueries).leftJoin(s.prompts, eq(s.prompts.id, s.searchQueries.promptId)).where(eq(s.searchQueries.projectId, p.id)).orderBy(desc(s.searchQueries.impressions)).limit(500);
      return {
        topics: ov.topicRankings.map((t) => {
          const qs = q.filter((x) => x.topic === t.topic);
          return { topic: t.topic, prompts: t.prompts, brandRank: t.brandRank, visibility: t.ranked.find((r) => r.isBrand)?.visibility, leader: t.ranked[0]?.name, search: qs.length ? { queries: qs.length, clicks: qs.reduce((n, x) => n + x.clicks, 0), impressions: qs.reduce((n, x) => n + x.impressions, 0), topQueries: qs.slice(0, 5).map((x) => x.query) } : null };
        }),
        unmatchedQueries: q.filter((x) => !x.topic).slice(0, 50),
      };
    },
  },
  {
    name: "list_search_queries",
    method: "GET",
    path: "/search-console/queries",
    description: "Google Search Console queries for the last 28 days with clicks, impressions, CTR, position and the tracked prompt each matches.",
    input: z.object({ questionsOnly: z.coerce.boolean().optional(), ...Paging }),
    run: async (ctx, i) => {
      const { topQueries } = await import("@/lib/gsc");
      const rows = await topQueries((await project(ctx)).id, { questionsOnly: i.questionsOnly as boolean, limit: 2000 });
      const { slice, pageInfo } = page(rows, i.limit as number, i.cursor as string);
      return { queries: slice, pageInfo };
    },
  },

  // -------------------------------------------------------------------- brand
  {
    name: "list_brand_competitors",
    method: "GET",
    path: "/brand/competitors",
    description: "Tracked, excluded and suggested competitors with how often answers name them.",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      return { competitors: await db.select().from(s.competitors).where(eq(s.competitors.projectId, (await project(ctx)).id)).orderBy(desc(s.competitors.seenCount)) };
    },
  },
  {
    name: "pin_competitors",
    method: "PUT",
    path: "/brand/competitors",
    description: "Replace the tracked list with exactly these competitors (pinned: research will not change it). Stored answers are re-analyzed.",
    write: true,
    input: z.object({ competitors: z.array(z.string().min(1)).min(1).max(64) }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const db = await getDb();
      const want = new Set((i.competitors as string[]).map((x) => x.toLowerCase()));
      const cur = await db.select().from(s.competitors).where(eq(s.competitors.projectId, p.id));
      for (const c of cur) if (c.status === "tracked" && !want.has(c.name.toLowerCase())) await setCompetitor(p.id, { name: c.name, status: "excluded" });
      for (const name of i.competitors as string[]) await setCompetitor(p.id, { name, status: "tracked" });
      await db.update(s.brands).set({ competitorsPinnedAt: new Date() }).where(eq(s.brands.projectId, p.id));
      return { pinned: (i.competitors as string[]).length };
    },
  },
  {
    name: "unpin_competitors",
    method: "DELETE",
    path: "/brand/competitors",
    description: "Clear the competitor pin so research can suggest changes again.",
    write: true,
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      await db.update(s.brands).set({ competitorsPinnedAt: null }).where(eq(s.brands.projectId, (await project(ctx)).id));
      return { pinned: false };
    },
  },
  {
    name: "update_brand_competitor",
    method: "PATCH",
    path: "/brand/competitors/{name}",
    description: "Set a competitor's domain or other names. Stored answers are re-analyzed.",
    write: true,
    input: z.object({ name: z.string(), domain: z.string().optional(), aliases: z.array(z.string()).optional() }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      await setCompetitor(p.id, { name: i.name as string, domain: i.domain as string, aliases: i.aliases as string[], status: "tracked" });
      return { ok: true };
    },
  },
  {
    name: "recalibrate_brand",
    method: "POST",
    path: "/brand/recalibrations",
    description: "Re-run matching on every stored answer with the current names, aliases and competitors, and list companies answers name often that are not tracked yet.",
    write: true,
    input: z.object({}),
    run: async (ctx) => {
      const p = await project(ctx);
      const { reanalyzeProject } = await import("@/lib/analyzer");
      await reanalyzeProject(p.id);
      const db = await getDb();
      const sug = await db.select().from(s.competitors).where(and(eq(s.competitors.projectId, p.id), eq(s.competitors.status, "suggested"))).orderBy(desc(s.competitors.seenCount)).limit(15);
      return { reanalyzed: true, suggestedCompetitors: sug.map((c) => ({ name: c.name, seenCount: c.seenCount })) };
    },
  },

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

  // ------------------------------------------------------------ opportunities
  {
    name: "list_opportunities",
    method: "GET",
    path: "/opportunities",
    description: "New pages worth writing (the article pipeline behind new_page actions), with state: planned, writing, claimed, open, creation_failed or dismissed.",
    input: z.object({ state: z.string().optional() }),
    run: async (ctx, i) => {
      const rows = await opp.listOpportunities((await project(ctx)).id);
      return { opportunities: i.state ? rows.filter((r) => r.state === i.state) : rows };
    },
  },
  {
    name: "get_opportunity",
    method: "GET",
    path: "/opportunities/{opportunityId}",
    description: "One opportunity.",
    input: z.object({ opportunityId: z.string() }),
    run: async (ctx, i) => {
      const o = (await opp.listOpportunities((await project(ctx)).id)).find((x) => x.id === i.opportunityId);
      if (!o) throw new ApiError(404, "not_found", "No such opportunity");
      return o;
    },
  },
  {
    name: "dismiss_opportunity",
    method: "POST",
    path: "/opportunities/{opportunityId}/dismissal",
    description: "Dismiss an opportunity.",
    write: true,
    input: z.object({ opportunityId: z.string() }),
    run: async (ctx, i) => {
      await ownAction(ctx, i.opportunityId as string);
      await ex.dismissAction(i.opportunityId as string, actor(ctx));
      return { state: "dismissed" };
    },
  },
  {
    name: "restore_opportunity",
    method: "DELETE",
    path: "/opportunities/{opportunityId}/dismissal",
    description: "Restore a dismissed opportunity.",
    write: true,
    input: z.object({ opportunityId: z.string() }),
    run: async (ctx, i) => {
      await ownAction(ctx, i.opportunityId as string);
      await ex.restoreAction(i.opportunityId as string, actor(ctx));
      return { state: "planned" };
    },
  },
  {
    name: "request_opportunity_plan",
    method: "POST",
    path: "/opportunities/{opportunityId}/plan-requests",
    description: "Have the Citewise pipeline write this page now (about 65 credits, held and charged only if a draft is saved).",
    write: true,
    cost: "about 65 credits",
    input: z.object({ opportunityId: z.string() }),
    run: async (ctx, i) => {
      await ownAction(ctx, i.opportunityId as string);
      return ex.executeAction(i.opportunityId as string, { mode: "agent", actor: actor(ctx) });
    },
  },
  {
    name: "get_opportunity_brief",
    method: "GET",
    path: "/opportunities/{opportunityId}/brief",
    description: "Everything your agent needs to write the page: buyer questions, voice and facts, cited sources, related pages, delivery format and how to submit. Free.",
    input: z.object({ opportunityId: z.string() }),
    run: async (ctx, i) => opp.brief((await project(ctx)).id, i.opportunityId as string),
  },
  {
    name: "claim_opportunity",
    method: "POST",
    path: "/opportunities/{opportunityId}/claims",
    description: "Claim a page for your agent for up to 120 minutes so Citewise does not write it at the same time. 409 if someone else holds it.",
    write: true,
    input: z.object({ opportunityId: z.string(), minutes: z.number().int().min(5).max(120).default(60) }),
    run: async (ctx, i) => opp.claim((await project(ctx)).id, i.opportunityId as string, "agent", actor(ctx), i.minutes as number),
  },
  {
    name: "release_opportunity_claim",
    method: "DELETE",
    path: "/opportunities/{opportunityId}/claims/current",
    description: "Release your claim without writing.",
    write: true,
    input: z.object({ opportunityId: z.string() }),
    run: async (ctx, i) => {
      await opp.release((await project(ctx)).id, i.opportunityId as string, actor(ctx));
      return { released: true };
    },
  },
  {
    name: "report_opportunity_agent_failure",
    method: "POST",
    path: "/opportunities/{opportunityId}/agent-failures",
    description: "Report that your agent could not write the page; the claim is released.",
    write: true,
    input: z.object({ opportunityId: z.string(), message: z.string().max(1000) }),
    run: async (ctx, i) => {
      await opp.reportFailure((await project(ctx)).id, i.opportunityId as string, "agent_failed", i.message as string);
      return { state: "creation_failed" };
    },
  },
  {
    name: "create_plan_batch",
    method: "POST",
    path: "/plan-batches",
    description: "Plan now: draft the top open pages (default 3, at most 20). Credits are the only limit.",
    write: true,
    cost: "about 65 credits per page",
    input: z.object({ count: z.number().int().min(1).max(20).default(3) }),
    run: async (ctx, i) => opp.planBatch((await project(ctx)).id, i.count as number, actor(ctx)),
  },

  // ------------------------------------------------------------------ content
  {
    name: "create_content",
    method: "POST",
    path: "/content",
    description: "Store a draft your agent wrote. article has exactly title, metaDescription (160 max), slug, keywords, bodyMarkdown (no front matter, no H1). Returns contentId, revisionId and linter findings.",
    write: true,
    input: z.object({ opportunityId: z.string(), article: z.record(z.string(), z.unknown()) }),
    run: async (ctx, i) => opp.submitFromAgent((await project(ctx)).id, i.opportunityId as string, i.article as Record<string, unknown>, actor(ctx)),
  },
  {
    name: "discard_content",
    method: "DELETE",
    path: "/content/{contentId}",
    description: "Discard a draft (it can be restored).",
    write: true,
    input: z.object({ contentId: z.string() }),
    run: async (ctx, i) => {
      const { p } = await ownContent(ctx, i.contentId as string);
      await opp.discardContent(p.id, i.contentId as string);
      return { state: "discarded" };
    },
  },
  {
    name: "restore_content",
    method: "POST",
    path: "/content/{contentId}/restorations",
    description: "Restore discarded content.",
    write: true,
    input: z.object({ contentId: z.string() }),
    run: async (ctx, i) => {
      const { p } = await ownContent(ctx, i.contentId as string);
      await opp.restoreContent(p.id, i.contentId as string);
      return { state: "drafted" };
    },
  },
  {
    name: "request_content_edit",
    method: "POST",
    path: "/content/{contentId}/edit-requests",
    description: "Ask Citewise to revise the draft with an instruction (15 credits). A new revision is stored; earlier ones are kept.",
    write: true,
    cost: "15 credits",
    input: z.object({ contentId: z.string(), instruction: z.string().min(3).max(2000) }),
    run: async (ctx, i) => {
      const { c } = await ownContent(ctx, i.contentId as string);
      if (c.state === "writing") throw new ApiError(409, "conflict", "This draft is already being written");
      const { enqueue } = await import("@/lib/jobs/queue");
      const db = await getDb();
      await db.update(s.content).set({ state: "writing", updatedAt: new Date() }).where(eq(s.content.id, c.id));
      await enqueue("article", { contentId: c.id, mode: "one_shot", instruction: i.instruction as string }, { maxAttempts: 1 });
      return { contentId: c.id, state: "writing" };
    },
  },
  {
    name: "list_content_revisions",
    method: "GET",
    path: "/content/{contentId}/revisions",
    description: "Every revision of a draft, newest first, with source (pipeline, agent, person) and linter findings.",
    input: z.object({ contentId: z.string() }),
    run: async (ctx, i) => {
      const { c } = await ownContent(ctx, i.contentId as string);
      const db = await getDb();
      const revs = await db.select().from(s.contentRevisions).where(eq(s.contentRevisions.contentId, c.id)).orderBy(desc(s.contentRevisions.createdAt));
      return { revisions: revs.map((r) => ({ id: r.id, title: r.frontmatter.title, source: r.source, basisRevisionId: r.basisRevisionId, findings: r.findings, needsReview: r.findings.some((f) => f.severity === "blocking"), current: r.id === c.currentRevisionId, createdAt: r.createdAt })) };
    },
  },
  {
    name: "add_content_revision",
    method: "POST",
    path: "/content/{contentId}/revisions",
    description: "Store a new revision (for example your agent's edit). Same article fields as create_content.",
    write: true,
    input: z.object({ contentId: z.string(), article: z.record(z.string(), z.unknown()) }),
    run: async (ctx, i) => {
      const { c } = await ownContent(ctx, i.contentId as string);
      return opp.storeRevision(c.id, opp.validateArticle(i.article as Record<string, unknown>), "agent");
    },
  },
  {
    name: "get_content_revision",
    method: "GET",
    path: "/content/{contentId}/revisions/{revisionId}",
    description: "One revision with its full article and structured data.",
    input: z.object({ contentId: z.string(), revisionId: z.string() }),
    run: async (ctx, i) => {
      const { c } = await ownContent(ctx, i.contentId as string);
      const db = await getDb();
      const [r] = await db.select().from(s.contentRevisions).where(and(eq(s.contentRevisions.id, i.revisionId as string), eq(s.contentRevisions.contentId, c.id)));
      if (!r) throw new ApiError(404, "not_found", "No such revision");
      return { ...r, article: { title: r.frontmatter.title, metaDescription: r.frontmatter.description, slug: r.frontmatter.slug, keywords: (r.frontmatter.keywords ?? "").split(", ").filter(Boolean), bodyMarkdown: r.bodyMarkdown } };
    },
  },
  {
    name: "list_content_destinations",
    method: "GET",
    path: "/content/{contentId}/destinations",
    description: "Where this content is or could be published, with the latest delivery state for each.",
    input: z.object({ contentId: z.string() }),
    run: async (ctx, i) => {
      const { p, c } = await ownContent(ctx, i.contentId as string);
      const [dests, dels] = await Promise.all([dlv.listDestinations(p.id), dlv.contentDeliveries(c.id)]);
      return { destinations: dests.map((d) => { const last = dels.find((x) => x.destinationId === d.id); return { destinationId: d.id, platform: d.platform, displayName: dlv.destinationView(d).displayName, state: last?.state ?? null, publishAt: last?.deliverAt ?? null, latestDeliveryId: last?.id ?? null }; }) };
    },
  },
  {
    name: "publish_content",
    method: "PUT",
    path: "/content/{contentId}/destinations/{destinationId}",
    description: "Publish to a destination now ({\"when\":\"now\"}) or later ({\"publishAt\": ISO time}). GitHub opens a pull request (20 credits); merging is up to you.",
    write: true,
    cost: "20 credits for a pull request",
    input: z.object({ contentId: z.string(), destinationId: z.string(), when: z.literal("now").optional(), publishAt: z.string().datetime().optional() }),
    run: async (ctx, i) => {
      const { p, c } = await ownContent(ctx, i.contentId as string);
      if (!!i.when === !!i.publishAt) throw new ApiError(400, "invalid_request", "Send when or publishAt, not both");
      const id_ = await dlv.publish(p.id, c.id, i.destinationId as string, i.when ? { now: true } : { at: new Date(i.publishAt as string) });
      return { deliveryId: id_, state: "scheduled" };
    },
  },
  {
    name: "cancel_content_publishing",
    method: "DELETE",
    path: "/content/{contentId}/destinations/{destinationId}",
    description: "Cancel a scheduled delivery. With an open pull request, send withdraw=true to close it.",
    write: true,
    input: z.object({ contentId: z.string(), destinationId: z.string(), withdraw: z.coerce.boolean().optional() }),
    run: async (ctx, i) => {
      const { p, c } = await ownContent(ctx, i.contentId as string);
      try {
        return await dlv.cancel(p.id, c.id, i.destinationId as string, !!i.withdraw);
      } catch (e) {
        throw new ApiError(409, "conflict", (e as Error).message);
      }
    },
  },
  {
    name: "list_content_deliveries",
    method: "GET",
    path: "/content/{contentId}/deliveries",
    description: "Every delivery attempt: scheduled, in_review (pull request open), live, failed or cancelled.",
    input: z.object({ contentId: z.string() }),
    run: async (ctx, i) => ({ deliveries: await dlv.contentDeliveries((await ownContent(ctx, i.contentId as string)).c.id) }),
  },
  {
    name: "list_content_publications",
    method: "GET",
    path: "/content/{contentId}/publications",
    description: "Where the page is live.",
    input: z.object({ contentId: z.string() }),
    run: async (ctx, i) => {
      const { c } = await ownContent(ctx, i.contentId as string);
      const db = await getDb();
      return { publications: await db.select().from(s.publications).where(eq(s.publications.contentId, c.id)) };
    },
  },
  {
    name: "mark_content_published",
    method: "POST",
    path: "/content/{contentId}/publications",
    description: "Record that the page is live at a URL (when you published it yourself). The action is marked done and checked.",
    write: true,
    input: z.object({ contentId: z.string(), url: z.string().url() }),
    run: async (ctx, i) => {
      const { p, c } = await ownContent(ctx, i.contentId as string);
      return { publicationId: await dlv.markPublished(p.id, c.id, i.url as string, actor(ctx)) };
    },
  },

  // ------------------------------------------------------------- destinations
  {
    name: "list_destinations",
    method: "GET",
    path: "/destinations",
    description: "Publishing destinations: GitHub, Webflow, Markdown.",
    input: z.object({}),
    run: async (ctx) => ({ destinations: (await dlv.listDestinations((await project(ctx)).id)).map(dlv.destinationView) }),
  },
  {
    name: "create_destination",
    method: "POST",
    path: "/destinations",
    description: "Add a destination ({\"platform\":\"github\"} or webflow), then configure it.",
    write: true,
    input: z.object({ platform: z.enum(["github", "webflow", "markdown"]) }),
    run: async (ctx, i) => ({ destinationId: await dlv.createDestination((await project(ctx)).id, i.platform as "github") }),
  },
  {
    name: "update_destination",
    method: "PATCH",
    path: "/destinations/{destinationId}",
    description: "Change publishing policy: autoPublish with cadence daily or weekly. Turning it on here turns it off on the project's other destinations.",
    write: true,
    input: z.object({ destinationId: z.string(), autoPublish: z.boolean(), cadence: z.enum(["daily", "weekly"]).optional() }),
    run: async (ctx, i) => {
      await dlv.setPolicy((await project(ctx)).id, i.destinationId as string, { autoPublish: i.autoPublish as boolean, cadence: (i.cadence as "daily") ?? null });
      return { ok: true };
    },
  },
  {
    name: "remove_destination",
    method: "DELETE",
    path: "/destinations/{destinationId}",
    description: "Remove a destination.",
    write: true,
    input: z.object({ destinationId: z.string() }),
    run: async (ctx, i) => {
      await dlv.removeDestination((await project(ctx)).id, i.destinationId as string);
      return { removed: true };
    },
  },
  {
    name: "configure_destination_github",
    method: "PUT",
    path: "/destinations/{destinationId}/github",
    description: "Connect a GitHub repository: owner, name, baseBranch, contentRoot (e.g. content/blog), publicRoutePattern (e.g. https://acme.com/blog/{slug}). The token is set in the app.",
    write: true,
    input: z.object({ destinationId: z.string(), owner: z.string(), name: z.string(), baseBranch: z.string().default("main"), contentRoot: z.string().default("content/blog"), publicRoutePattern: z.string().optional() }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const db = await getDb();
      await db.update(s.destinations).set({ owner: i.owner as string, repo: i.name as string, baseBranch: i.baseBranch as string, contentRoot: i.contentRoot as string, publicRoutePattern: (i.publicRoutePattern as string) ?? null, status: "unchecked" }).where(and(eq(s.destinations.id, i.destinationId as string), eq(s.destinations.projectId, p.id)));
      return { destinationId: i.destinationId, repository: `${i.owner}/${i.name}`, fileExtension: "md", requiredFrontmatter: ["title", "description", "slug", "date"] };
    },
  },
  {
    name: "configure_destination_webflow",
    method: "PUT",
    path: "/destinations/{destinationId}/webflow",
    description: "Connect a Webflow CMS collection: token (CMS write), collectionId, optional bodyField, summaryField and publicRoutePattern. Items are created as drafts.",
    write: true,
    input: z.object({ destinationId: z.string(), token: z.string().optional(), collectionId: z.string(), bodyField: z.string().optional(), summaryField: z.string().optional(), publicRoutePattern: z.string().optional() }),
    run: async (ctx, i) => {
      await dlv.configureWebflow((await project(ctx)).id, i.destinationId as string, i as never);
      return { ok: true };
    },
  },

  // -------------------------------------------------------- actions, changes
  {
    name: "check_action_again",
    method: "POST",
    path: "/actions/{actionId}/checks",
    description: "Check a done action again (optionally at a new URL): the page is fetched and the action becomes verified or unverified.",
    write: true,
    input: z.object({ actionId: z.string(), url: z.string().url().optional() }),
    run: async (ctx, i) => {
      const { a } = await ownAction(ctx, i.actionId as string);
      const db = await getDb();
      await db.update(s.actions).set({ status: "done", ...(i.url ? { doneUrl: i.url as string } : {}) }).where(eq(s.actions.id, a.id));
      await ex.verifyAction(a.id);
      const [after] = await db.select().from(s.actions).where(eq(s.actions.id, a.id));
      return { status: after.status, checkNote: after.checkNote };
    },
  },
  {
    name: "get_site_change",
    method: "GET",
    path: "/site-changes/{changeId}",
    description: "A prepared code change: file, summary, diff hunks and pull request state.",
    input: z.object({ changeId: z.string() }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const db = await getDb();
      const [c] = await db.select().from(s.siteChanges).where(and(eq(s.siteChanges.id, i.changeId as string), eq(s.siteChanges.projectId, p.id)));
      if (!c) throw new ApiError(404, "not_found", "No such change");
      return { ...c, newContent: undefined, fallback: c.filePath ? null : "copy_prompt" };
    },
  },
  {
    name: "discard_site_change",
    method: "DELETE",
    path: "/site-changes/{changeId}",
    description: "Discard a prepared change that has no pull request.",
    write: true,
    input: z.object({ changeId: z.string() }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const db = await getDb();
      const [c] = await db.select().from(s.siteChanges).where(and(eq(s.siteChanges.id, i.changeId as string), eq(s.siteChanges.projectId, p.id)));
      if (!c) throw new ApiError(404, "not_found", "No such change");
      await ex.discardChange(c.id);
      return { status: "discarded" };
    },
  },

  // ------------------------------------------------------- agent connect etc
  {
    name: "start_agent_connect",
    method: "POST",
    path: "/agent-connect",
    description: "For an agent without an account: propose a setup (site, brandName, competitors, prompts). Returns connectUrl and userCode to show the person, and pollToken. No key needed.",
    write: true,
    public: true,
    input: z.object({ site: z.string(), brandName: z.string().optional(), description: z.string().optional(), audience: z.string().optional(), competitors: z.array(z.any()).optional(), prompts: z.array(z.any()).optional(), notConfusedWith: z.array(z.any()).optional(), locale: z.string().optional() }),
    run: async (_ctx, i) => (await import("@/lib/agent-connect")).start(i),
  },
  {
    name: "get_agent_connect",
    method: "GET",
    path: "/agent-connect/{pollToken}",
    description: "Poll an agent connect session every intervalSeconds: pending, approved (with apiKey, once), consumed, denied or expired. No key needed.",
    public: true,
    input: z.object({ pollToken: z.string() }),
    run: async (_ctx, i) => (await import("@/lib/agent-connect")).poll(i.pollToken as string),
  },
  {
    name: "get_project",
    method: "GET",
    path: "/projects/{projectId}",
    description: "One project with setup state, scan schedule, engines and prompt use.",
    input: z.object({ projectId: z.string() }),
    run: async (ctx, i) => {
      const p = await project({ ...ctx, projectHeader: i.projectId as string });
      return { id: p.id, name: p.name, domain: p.domain, status: p.setupState, setup: { state: p.setupState, reason: p.setupReason }, platforms: p.platforms, cadence: p.cadence, locale: p.locale, lastScanAt: p.lastScanAt, nextScanAt: p.nextScanAt, prompts: await promptCap(p.id), createdAt: p.createdAt };
    },
  },
  {
    name: "get_billing",
    method: "GET",
    path: "/billing",
    description: "Plan state (trialing, active, lapsed), whether this person can manage billing, and links. The API never charges a card.",
    input: z.object({}),
    run: async (ctx) => {
      const { planState } = await import("@/lib/billing");
      const { appUrl } = await import("@/lib/notify");
      return { plan: await planState(ctx.auth.workspaceId), canManage: ctx.auth.role === "owner", links: { manageBilling: appUrl("/w/billing"), buyCredits: appUrl("/w/billing#credits"), changePlan: appUrl("/w/billing#plan") } };
    },
  },
  {
    name: "get_pricing",
    method: "GET",
    path: "/pricing",
    description: "Plans and prices: prompt capacity, cadences, engines, credit packs and what each credit buys. No key needed.",
    public: true,
    input: z.object({ prompts: z.coerce.number().optional(), cadence: z.enum(["weekly", "every_other_day", "daily"]).optional(), credits: z.coerce.number().optional(), claude: z.coerce.boolean().optional() }),
    run: async (_ctx, i) => {
      const { quote, CREDIT_COST_NOTES, TOPUP_PACKS, CADENCE_LABEL, answersPerMonth } = await import("@/lib/plans");
      const q = { promptCap: (i.prompts as number) ?? 400, cadence: (i.cadence as "weekly") ?? "every_other_day", platformCount: 6, credits: (i.credits as number) ?? 2000, claude: !!i.claude };
      const pr = quote(q);
      return {
        currency: "USD",
        promptCapacity: { min: 50, max: 1000, step: 50 },
        cadences: Object.entries(CADENCE_LABEL).filter(([k]) => k !== "manual").map(([id, label]) => ({ id, label })),
        platforms: ["chatgpt", "gemini", "perplexity", "google_ai_mode", "google_ai_overview", "copilot", { id: "claude", addon: true }],
        workCredits: [1000, 2000, 5000, 10000],
        creditCosts: CREDIT_COST_NOTES,
        topups: TOPUP_PACKS,
        trial: { days: 14 },
        quote: { ...q, answersPerMonth: answersPerMonth(q), monthlyUsd: pr.monthly + pr.claudeMonthly },
      };
    },
  },
  {
    name: "update_webhook",
    method: "PATCH",
    path: "/webhooks/{webhookId}",
    description: "Rename, enable or disable a webhook, or change its categories.",
    write: true,
    input: z.object({ webhookId: z.string(), name: z.string().optional(), enabled: z.boolean().optional(), categories: z.array(CATEGORY).optional() }),
    run: async (ctx, i) => {
      const db = await getDb();
      const patch = Object.fromEntries(Object.entries({ name: i.name, enabled: i.enabled, categories: i.categories }).filter(([, v]) => v !== undefined));
      await db.update(s.webhooks).set(patch).where(and(eq(s.webhooks.id, i.webhookId as string), eq(s.webhooks.workspaceId, ctx.auth.workspaceId)));
      return { ok: true };
    },
  },
  {
    name: "list_notification_rules",
    method: "GET",
    path: "/notification-rules",
    description: "Your notification rules, one per category, with channels, batching and quiet hours. Defaults are created on first read.",
    input: z.object({}),
    run: async (ctx) => ({ rules: await (await import("@/lib/notify")).rulesFor(ctx.auth.workspaceId, ctx.auth.userId) }),
  },
  {
    name: "update_notification_rule",
    method: "PATCH",
    path: "/notification-rules/{category}",
    description: "Change one of your own rules: channels (chat, email, slack, discord, telegram, whatsapp), isActive, batching window, quiet hours (HH:MM and timezone). Workspace webhooks choose their categories on the webhook itself.",
    write: true,
    input: z.object({ category: CATEGORY, channels: z.array(CHANNEL).optional(), isActive: z.boolean().optional(), batchingEnabled: z.boolean().optional(), batchWindowMinutes: z.number().int().min(5).max(1440).optional(), quietHoursStart: z.string().regex(/^\d\d:\d\d$/).nullable().optional(), quietHoursEnd: z.string().regex(/^\d\d:\d\d$/).nullable().optional(), quietHoursTimezone: z.string().optional() }),
    run: async (ctx, i) => {
      const { updateRule } = await import("@/lib/notify");
      const { category, ...patch } = i as { category: NotificationCategory } & Record<string, unknown>;
      await updateRule(ctx.auth.workspaceId, ctx.auth.userId, category, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
      return { ok: true };
    },
  },
  {
    name: "list_notifications",
    method: "GET",
    path: "/notifications",
    description: "Recent notifications in this workspace, newest first.",
    input: z.object({ ...Paging }),
    run: async (ctx, i) => {
      const db = await getDb();
      const rows = await db.select().from(s.notifications).where(eq(s.notifications.workspaceId, ctx.auth.workspaceId)).orderBy(desc(s.notifications.createdAt)).limit(200);
      const { slice, pageInfo } = page(rows, i.limit as number, i.cursor as string);
      return { notifications: slice, pageInfo };
    },
  },

  // ----------------------------------------------------------------- outreach
  {
    name: "list_contacts",
    method: "GET",
    path: "/contacts",
    description: "Contacts in this workspace. Filter with q (name, email, company, title), tag or status (valid, risky, invalid, catch_all, unknown).",
    input: z.object({ q: z.string().optional(), tag: z.string().optional(), status: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) }),
    run: async (ctx, i) => (await import("@/lib/outreach/contacts")).listContacts(ctx.auth.workspaceId, i as never),
  },
  {
    name: "add_contacts",
    method: "POST",
    path: "/contacts",
    description: "Add or update contacts (matched by email).",
    write: true,
    input: z.object({ contacts: z.array(z.object({ email: z.string().email().optional(), firstName: z.string().optional(), lastName: z.string().optional(), company: z.string().optional(), domain: z.string().optional(), title: z.string().optional(), linkedinUrl: z.string().optional(), tags: z.array(z.string()).optional(), notes: z.string().optional() })).min(1).max(500) }),
    run: async (ctx, i) => (await import("@/lib/outreach/contacts")).upsertContacts(ctx.auth.workspaceId, i.contacts as never, "manual"),
  },
  {
    name: "import_contacts_csv",
    method: "POST",
    path: "/contacts/imports",
    description: "Import contacts from CSV text. Headers like email, first name, last name, company, website, title, linkedin are recognized.",
    write: true,
    input: z.object({ csv: z.string().max(5_000_000), tags: z.array(z.string()).optional() }),
    run: async (ctx, i) => (await import("@/lib/outreach/contacts")).importCsv(ctx.auth.workspaceId, i.csv as string, (i.tags as string[]) ?? []),
  },
  {
    name: "find_person",
    method: "POST",
    path: "/leads/lookups",
    description: "Find one person's work email, title and LinkedIn from their name and company or domain. 10 credits when a verified email is found. Set save to add them to contacts.",
    write: true,
    cost: "10 credits per verified email",
    input: z.object({ name: z.string(), company: z.string().optional(), domain: z.string().optional(), save: z.boolean().default(false) }),
    run: async (ctx, i) => {
      const { findPerson } = await import("@/lib/outreach/leads");
      const credits = await import("@/lib/credits");
      const { CREDIT_COSTS } = await import("@/lib/plans");
      await credits.ensure(ctx.auth.workspaceId, CREDIT_COSTS.lead_verified_email);
      const lead = await findPerson({ name: i.name as string, company: i.company as string, domain: i.domain as string });
      if (lead?.email && lead.emailStatus === "valid") await credits.charge(ctx.auth.workspaceId, lead.phone ? CREDIT_COSTS.lead_verified_mobile : CREDIT_COSTS.lead_verified_email, `Lead: ${i.name}`, undefined, "lead_verified_email");
      if (lead && i.save) await (await import("@/lib/outreach/contacts")).upsertContacts(ctx.auth.workspaceId, [{ ...lead, emailStatus: undefined } as never], "lookup");
      return { lead };
    },
  },
  {
    name: "search_leads",
    method: "POST",
    path: "/leads/searches",
    description: "Bulk lead search: people at given company domains, filtered by job titles or seniority. Searching is free; save charges 10 credits per lead with a verified email.",
    write: true,
    input: z.object({ domains: z.array(z.string()).max(25).optional(), titles: z.array(z.string()).max(10).optional(), seniority: z.array(z.string()).optional(), limit: z.number().int().min(1).max(100).default(25), save: z.boolean().default(false), tags: z.array(z.string()).optional() }),
    run: async (ctx, i) => {
      const { searchLeads } = await import("@/lib/outreach/leads");
      const leads = await searchLeads(i as never);
      if (i.save) {
        const credits = await import("@/lib/credits");
        const { CREDIT_COSTS } = await import("@/lib/plans");
        const verified = leads.filter((l) => l.email && l.emailStatus === "valid");
        await credits.ensure(ctx.auth.workspaceId, verified.length * CREDIT_COSTS.lead_verified_email);
        await (await import("@/lib/outreach/contacts")).upsertContacts(ctx.auth.workspaceId, leads.filter((l) => l.email).map((l) => ({ email: l.email, firstName: l.firstName, lastName: l.lastName, company: l.company, domain: l.domain, title: l.title, linkedinUrl: l.linkedinUrl, phone: l.phone, location: l.location, tags: (i.tags as string[]) ?? [] })) as never, "lead_search");
        if (verified.length) await credits.charge(ctx.auth.workspaceId, verified.length * CREDIT_COSTS.lead_verified_email, `${verified.length} leads with verified email`, undefined, "lead_verified_email");
      }
      return { leads, saved: !!i.save };
    },
  },
  {
    name: "verify_contacts",
    method: "POST",
    path: "/contacts/verifications",
    description: "Verify contacts' email addresses. Invalid addresses are never emailed.",
    write: true,
    input: z.object({ contactIds: z.array(z.string()).min(1).max(200) }),
    run: async (ctx, i) => ({ results: await (await import("@/lib/outreach/contacts")).verifyContacts(ctx.auth.workspaceId, i.contactIds as string[]) }),
  },
  {
    name: "list_inboxes",
    method: "GET",
    path: "/inboxes",
    description: "Connected sending inboxes with their warm-up capacity today, send window and timezone.",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      const { dailyCapacity } = await import("@/lib/outreach/campaigns");
      const rows = await db.select().from(s.inboxes).where(eq(s.inboxes.workspaceId, ctx.auth.workspaceId));
      return { inboxes: rows.map((b) => ({ id: b.id, email: b.email, sendAs: b.sendAs, aliases: b.aliases, provider: b.provider, capacityToday: dailyCapacity(b), window: `${b.windowStart}-${b.windowEnd} ${b.timezone}`, status: b.status })) };
    },
  },
  {
    name: "list_campaigns",
    method: "GET",
    path: "/campaigns",
    description: "Outreach campaigns with message counts by status.",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      const { campaignStats } = await import("@/lib/outreach/campaigns");
      const rows = await db.select().from(s.campaigns).where(eq(s.campaigns.projectId, (await project(ctx)).id)).orderBy(desc(s.campaigns.createdAt));
      return { campaigns: await Promise.all(rows.map(async (c) => ({ ...c, counts: await campaignStats(c.id) }))) };
    },
  },
  {
    name: "create_campaign",
    method: "POST",
    path: "/campaigns",
    description: "Create an outreach campaign: goal, optional subject/body template with {{first_name}} {{company}}, a voice sample to match, follow-up after N days, and sending inboxes. Optionally tie it to an outreach action.",
    write: true,
    input: z.object({ name: z.string(), goal: z.string(), actionId: z.string().optional(), subjectTemplate: z.string().optional(), bodyTemplate: z.string().optional(), voiceSample: z.string().optional(), followUpDays: z.number().int().min(1).max(30).optional(), followUpTemplate: z.string().optional(), inboxIds: z.array(z.string()).optional() }),
    run: async (ctx, i) => {
      const out = await import("@/lib/outreach/campaigns");
      await out.assertCanUseInboxes(ctx.auth.workspaceId, ctx.auth, (i.inboxIds as string[] | undefined) ?? []);
      return { campaignId: await out.createCampaign((await project(ctx)).id, i as never) };
    },
  },
  {
    name: "add_campaign_recipients",
    method: "POST",
    path: "/campaigns/{campaignId}/recipients",
    description: "Add contacts to a campaign. Each gets a personalized draft (2 credits) that waits for approval. Nothing is sent yet.",
    write: true,
    cost: "2 credits per draft",
    input: z.object({ campaignId: z.string(), contactIds: z.array(z.string()).min(1).max(500) }),
    run: async (ctx, i) => {
      await ownCampaign(ctx, i.campaignId as string);
      return (await import("@/lib/outreach/campaigns")).addRecipients(i.campaignId as string, i.contactIds as string[]);
    },
  },
  {
    name: "list_campaign_messages",
    method: "GET",
    path: "/campaigns/{campaignId}/messages",
    description: "Drafts, scheduled and sent messages in a campaign.",
    input: z.object({ campaignId: z.string(), status: z.string().optional() }),
    run: async (ctx, i) => {
      await ownCampaign(ctx, i.campaignId as string);
      const db = await getDb();
      const rows = await db.select({ m: s.outreachMessages, email: s.contacts.email, name: s.contacts.firstName, company: s.contacts.company }).from(s.outreachMessages).innerJoin(s.contacts, eq(s.contacts.id, s.outreachMessages.contactId)).where(and(eq(s.outreachMessages.campaignId, i.campaignId as string), i.status ? eq(s.outreachMessages.status, i.status as "draft") : undefined)).orderBy(asc(s.outreachMessages.createdAt));
      return { messages: rows.map((r) => ({ ...r.m, to: r.email, firstName: r.name, company: r.company })) };
    },
  },
  {
    name: "approve_campaign_messages",
    method: "POST",
    path: "/campaigns/{campaignId}/approvals",
    description: "Approve drafts for sending (messageIds, or all: true). Addresses are verified first; sends are spread across inboxes within their windows and warm-up limits. Sending is free.",
    write: true,
    input: z.object({ campaignId: z.string(), messageIds: z.array(z.string()).optional(), all: z.boolean().optional() }),
    run: async (ctx, i) => {
      await ownCampaign(ctx, i.campaignId as string);
      return (await import("@/lib/outreach/campaigns")).approve(i.campaignId as string, i.all ? "all" : ((i.messageIds as string[]) ?? []), ctx.auth);
    },
  },

  // ------------------------------------------------------------------- social
  {
    name: "list_social_posts",
    method: "GET",
    path: "/social/posts",
    description: "Monitored posts ranked for reply value: threads AI assistants cite first, then people asking for recommendations, relevance and recency.",
    input: z.object({ platform: z.string().optional(), status: z.enum(["new", "replied", "ignored"]).optional(), intent: z.string().optional(), days: z.coerce.number().optional() }),
    run: async (ctx, i) => ({ posts: (await (await import("@/lib/social")).listPosts((await project(ctx)).id, i as never)).slice(0, 100) }),
  },
  {
    name: "search_social",
    method: "POST",
    path: "/social/searches",
    description: "Search one network now (reddit, hackernews, youtube, x, linkedin, tiktok, instagram, facebook) without saving. 10 credits.",
    write: true,
    cost: "10 credits",
    input: z.object({ platform: z.enum(["reddit", "hackernews", "youtube", "x", "linkedin", "tiktok", "instagram", "facebook"]), query: z.string().min(2) }),
    run: async (ctx, i) => {
      const { searchPlatform } = await import("@/lib/social/sources");
      return { posts: (await searchPlatform(i.platform as "reddit", i.query as string)).slice(0, 30) };
    },
  },
  {
    name: "search_creators",
    method: "POST",
    path: "/social/creators",
    description: "Find creators and channels in a niche (YouTube, or other networks through the data vendor), with follower counts. 10 credits.",
    write: true,
    cost: "10 credits",
    input: z.object({ query: z.string(), platform: z.enum(["youtube", "tiktok", "instagram", "x", "linkedin"]).default("youtube") }),
    run: async (_ctx, i) => ({ creators: await (await import("@/lib/social/sources")).searchCreators(i.query as string, i.platform as "youtube") }),
  },
  {
    name: "get_social_trends",
    method: "GET",
    path: "/social/trends",
    description: "Phrases that keep coming up in monitored posts over the last days.",
    input: z.object({ days: z.coerce.number().int().min(1).max(30).default(7) }),
    run: async (ctx, i) => ({ trends: await (await import("@/lib/social")).trending((await project(ctx)).id, i.days as number) }),
  },
  {
    name: "list_social_monitors",
    method: "GET",
    path: "/social/monitors",
    description: "Social monitors: terms, networks and when they last ran.",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      return { monitors: await db.select().from(s.socialMonitors).where(eq(s.socialMonitors.projectId, (await project(ctx)).id)) };
    },
  },
  {
    name: "create_social_monitor",
    method: "POST",
    path: "/social/monitors",
    description: "Watch networks for terms (brand, competitors, category phrases). Runs every 6 hours.",
    write: true,
    input: z.object({ name: z.string(), terms: z.array(z.string()).min(1).max(12), excludeTerms: z.array(z.string()).optional(), platforms: z.array(z.enum(["reddit", "hackernews", "youtube", "x", "linkedin", "tiktok", "instagram", "facebook"])).min(1) }),
    run: async (ctx, i) => {
      const { createMonitor } = await import("@/lib/social");
      const { enqueue } = await import("@/lib/jobs/queue");
      const mid = await createMonitor((await project(ctx)).id, i as never);
      await enqueue("social", { monitorId: mid }, { maxAttempts: 1 });
      return { monitorId: mid };
    },
  },
  {
    name: "draft_social_reply",
    method: "POST",
    path: "/social/posts/{postId}/replies",
    description: "Draft a helpful reply to a post that discloses the affiliation (5 credits). Nothing is posted.",
    write: true,
    cost: "5 credits",
    input: z.object({ postId: z.string() }),
    run: async (ctx, i) => {
      await ownPost(ctx, i.postId as string);
      return { draft: await (await import("@/lib/social")).draftReply(i.postId as string) };
    },
  },
  {
    name: "add_social_post_to_plan",
    method: "POST",
    path: "/social/posts/{postId}/plan-items",
    description: "Put a thread on the plan as community work.",
    write: true,
    input: z.object({ postId: z.string() }),
    run: async (ctx, i) => {
      await ownPost(ctx, i.postId as string);
      return { actionId: await (await import("@/lib/social")).addPostToPlan(i.postId as string) };
    },
  },

  // ---------------------------------------------------------------- workflows
  {
    name: "list_workflow_recipes",
    method: "GET",
    path: "/workflows/recipes",
    description: "Tested workflow recipes, and every step type with its settings.",
    input: z.object({}),
    run: async () => {
      const { RECIPES, STEPS } = await import("@/lib/workflows");
      return { recipes: RECIPES.map((r) => ({ id: r.id, name: r.name, description: r.description, schedule: r.schedule, approvalMode: r.approvalMode, steps: r.steps().map((x) => x.type) })), steps: Object.entries(STEPS).map(([type, d]) => ({ type, label: d.label, description: d.description, settings: Object.keys(d.config.shape) })) };
    },
  },
  {
    name: "list_workflows",
    method: "GET",
    path: "/workflows",
    description: "Workflows with schedule, approval mode, status and next run.",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      return { workflows: await db.select().from(s.workflows).where(eq(s.workflows.projectId, (await project(ctx)).id)).orderBy(desc(s.workflows.createdAt)) };
    },
  },
  {
    name: "get_workflow",
    method: "GET",
    path: "/workflows/{workflowId}",
    description: "One workflow with its recent runs and each step's result.",
    input: z.object({ workflowId: z.string() }),
    run: async (ctx, i) => {
      const wf = await ownWorkflow(ctx, i.workflowId as string);
      const db = await getDb();
      return { ...wf, runs: await db.select().from(s.workflowRuns).where(eq(s.workflowRuns.workflowId, wf.id)).orderBy(desc(s.workflowRuns.createdAt)).limit(10) };
    },
  },
  {
    name: "create_workflow",
    method: "POST",
    path: "/workflows",
    description: "Create a workflow from a recipe id, or from steps ([{type, config}]) with a schedule ({kind: manual|daily|weekly, time: HH:MM, weekday}). Ask the person about schedule and approvals first if unclear.",
    write: true,
    input: z.object({
      recipe: z.string().optional(),
      name: z.string().optional(),
      steps: z.array(z.object({ type: z.string(), label: z.string().optional(), config: z.record(z.string(), z.unknown()).default({}) })).optional(),
      schedule: z.object({ kind: z.enum(["manual", "daily", "weekly", "once"]), time: z.string().optional(), weekday: z.number().optional(), at: z.string().optional() }).optional(),
      timezone: z.string().optional(),
      approvalMode: z.enum(["every_run", "first_run", "never", "notify"]).optional(),
    }),
    run: async (ctx, i) => {
      const wf = await import("@/lib/workflows");
      const { id } = await import("@/lib/ids");
      const p = await project(ctx);
      const r = i.recipe ? wf.RECIPES.find((x) => x.id === i.recipe) : null;
      if (i.recipe && !r) throw new ApiError(400, "invalid_request", "Unknown recipe");
      const steps = r ? r.steps() : ((i.steps as { type: string; label?: string; config: Record<string, unknown> }[]) ?? []).map((x) => ({ id: id("stp"), ...x }));
      if (!steps.length) throw new ApiError(400, "invalid_request", "Give a recipe or steps");
      return { workflowId: await wf.createWorkflow(p.id, { name: (i.name as string) ?? r?.name ?? "Workflow", description: r?.description, recipe: r?.id ?? null, steps, schedule: (i.schedule as never) ?? r?.schedule ?? { kind: "manual" }, timezone: i.timezone as string, approvalMode: (i.approvalMode as never) ?? r?.approvalMode }) };
    },
  },
  {
    name: "run_workflow",
    method: "POST",
    path: "/workflows/{workflowId}/runs",
    description: "Start a workflow run now. 409 workflow_conflict if one is in progress; send replace: true to cancel it and start over.",
    write: true,
    input: z.object({ workflowId: z.string(), replace: z.boolean().optional() }),
    run: async (ctx, i) => {
      await ownWorkflow(ctx, i.workflowId as string);
      return { runId: await (await import("@/lib/workflows")).startRun(i.workflowId as string, "api", { replace: !!i.replace }) };
    },
  },
  {
    name: "approve_workflow_run",
    method: "POST",
    path: "/workflow-runs/{runId}/approval",
    description: "Approve a run that is waiting for approval.",
    write: true,
    input: z.object({ runId: z.string() }),
    run: async (ctx, i) => {
      await ownRun(ctx, i.runId as string);
      await (await import("@/lib/workflows")).approveRun(i.runId as string, ctx.auth.userId);
      return { status: "queued" };
    },
  },
  {
    name: "cancel_workflow_run",
    method: "DELETE",
    path: "/workflow-runs/{runId}",
    description: "Cancel a run.",
    write: true,
    input: z.object({ runId: z.string() }),
    run: async (ctx, i) => {
      await ownRun(ctx, i.runId as string);
      await (await import("@/lib/workflows")).cancelRun(i.runId as string);
      return { status: "cancelled" };
    },
  },
  {
    name: "resume_workflow_run",
    method: "POST",
    path: "/workflow-runs/{runId}/resumptions",
    description: "Resume a failed run from the step that failed.",
    write: true,
    input: z.object({ runId: z.string() }),
    run: async (ctx, i) => {
      await ownRun(ctx, i.runId as string);
      await (await import("@/lib/workflows")).resumeRun(i.runId as string);
      return { status: "queued" };
    },
  },

  // --------------------------------------------------------------- slideshows
  {
    name: "create_slideshow",
    method: "POST",
    path: "/slideshows",
    description: "Write a carousel slideshow for TikTok or Instagram on a topic (10 credits): hook, 4 to 8 slides, caption and hashtags.",
    write: true,
    cost: "10 credits",
    input: z.object({ topic: z.string().min(3), style: z.enum(["light", "dark", "accent"]).default("light") }),
    run: async (ctx, i) => ({ slideshowId: await (await import("@/lib/content/slideshow")).createSlideshow((await project(ctx)).id, i.topic as string, i.style as "light") }),
  },
  {
    name: "list_slideshows",
    method: "GET",
    path: "/slideshows",
    description: "Slideshows written for this project.",
    input: z.object({}),
    run: async (ctx) => ({ slideshows: await (await import("@/lib/content/slideshow")).listSlideshows((await project(ctx)).id) }),
  },
];

async function ownCampaign(ctx: Ctx, campaignId: string) {
  const db = await getDb();
  const [c] = await db.select().from(s.campaigns).where(and(eq(s.campaigns.id, campaignId), eq(s.campaigns.projectId, (await project(ctx)).id)));
  if (!c) throw new ApiError(404, "not_found", "No such campaign");
  return c;
}

async function ownPost(ctx: Ctx, postId: string) {
  const db = await getDb();
  const [p] = await db.select().from(s.socialPosts).where(and(eq(s.socialPosts.id, postId), eq(s.socialPosts.projectId, (await project(ctx)).id)));
  if (!p) throw new ApiError(404, "not_found", "No such post");
  return p;
}

async function ownWorkflow(ctx: Ctx, workflowId: string) {
  const db = await getDb();
  const [w] = await db.select().from(s.workflows).where(and(eq(s.workflows.id, workflowId), eq(s.workflows.projectId, (await project(ctx)).id)));
  if (!w) throw new ApiError(404, "not_found", "No such workflow");
  return w;
}

async function ownRun(ctx: Ctx, runId: string) {
  const db = await getDb();
  const [r] = await db.select().from(s.workflowRuns).where(and(eq(s.workflowRuns.id, runId), eq(s.workflowRuns.projectId, (await project(ctx)).id)));
  if (!r) throw new ApiError(404, "not_found", "No such run");
  return r;
}

