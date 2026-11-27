import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { overview, promptAnalytics, sourcesAnalytics, METRIC_DEFINITIONS } from "@/lib/metrics";
import { addPrompts, editPrompt, promptCap, setPromptStatus, PromptError } from "@/lib/services/prompts";
import { setCompetitor, updateBrand } from "@/lib/services/projects";
import { createRun, ConflictError, runProgress } from "@/lib/scans";
import { listAnswers } from "@/lib/data/answers";
import * as ex from "@/lib/actions/execute";
import { buildAgentPrompt } from "@/lib/actions/agent-prompt";
import { researchState, startResearch, ResearchConflictError } from "@/lib/research";
import { balance, recentCharges, InsufficientCreditsError } from "@/lib/credits";
import { id, randomHex } from "@/lib/ids";
import { isPublicHttpsUrl } from "@/lib/notify";
import { platformInfo } from "@/lib/platforms";
import { PlanInactiveError } from "@/lib/billing";
import { OpportunityError } from "@/lib/content/opportunities";
import { DeliveryError } from "@/lib/content/delivery";
import { WorkflowConflictError } from "@/lib/workflows";
import { TeamError } from "@/lib/team";
import { OutreachError } from "@/lib/outreach/campaigns";
import { ChatError } from "@/lib/chat/agent";

import { ApiError, project, ownAction, page, Range, Paging, type Op } from "./common";
import { MORE_OPS } from "./ops-more";
export { ApiError, type ApiAuth, type Ctx, type Op } from "./common";

export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  if (e instanceof z.ZodError) return new ApiError(400, "invalid_request", "Invalid fields", e.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
  if (e instanceof InsufficientCreditsError) return new ApiError(402, "insufficient_credits", e.message);
  if (e instanceof ConflictError || e instanceof ResearchConflictError) return new ApiError(409, "conflict", e.message);
  if (e instanceof PromptError) return new ApiError(e.code === "not_found" ? 404 : e.code === "cap" ? 422 : 400, e.code === "not_found" ? "not_found" : e.code === "cap" ? "unprocessable" : "invalid_request", e.message);
  if (e instanceof PlanInactiveError) return new ApiError(402, "plan_inactive", e.message);
  if (e instanceof OpportunityError) return new ApiError(e.code === "not_found" ? 404 : e.code === "invalid" ? 400 : 409, e.code === "not_found" ? "not_found" : e.code === "invalid" ? "invalid_request" : "conflict", e.message);
  if (e instanceof WorkflowConflictError) return new ApiError(409, "workflow_conflict", e.message, { runId: e.runId });
  if (e instanceof TeamError) return new ApiError(403, "forbidden", e.message);
  if (e instanceof DeliveryError || e instanceof OutreachError || e instanceof ChatError) return new ApiError(422, "unprocessable", e.message);
  if (e instanceof ex.ActionError) return new ApiError(e.code === "invalid_state" || e.code === "closed" ? 409 : 422, e.code === "invalid_state" || e.code === "closed" ? "conflict" : "unprocessable", e.message);
  console.error("[api]", e);
  return new ApiError(500, "internal_error", "Something went wrong. Retry once, then contact support with the request id.");
}

function actionView(a: typeof s.actions.$inferSelect) {
  return {
    id: a.id,
    kind: a.kind,
    problem: a.problem,
    title: a.title,
    why: a.why,
    details: a.details,
    impact: a.impact,
    effort: a.effort,
    rank: a.rank,
    status: a.status,
    targetUrl: a.targetUrl,
    owner: a.owner,
    promptIds: a.promptIds,
    evidence: a.evidence,
    doneUrl: a.doneUrl,
    checkNote: a.checkNote,
    updatedAt: a.updatedAt,
  };
}

const CORE_OPS: Op[] = [
  {
    name: "get_me",
    method: "GET",
    path: "/me",
    description: "The workspace this key belongs to, its plan, credits and the active project.",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, ctx.auth.workspaceId));
      const [u] = await db.select().from(s.users).where(eq(s.users.id, ctx.auth.userId));
      const p = await project(ctx).catch(() => null);
      return { workspace: { id: w.id, name: w.name, plan: w.plan, trialEndsAt: w.trialEndsAt }, user: { id: u.id, email: u.email, role: ctx.auth.role }, credits: await balance(w.id), activeProject: p ? { id: p.id, domain: p.domain, name: p.name } : null };
    },
  },
  {
    name: "list_projects",
    method: "GET",
    path: "/projects",
    description: "Active projects, newest first. Send X-Citewise-Project to choose one; otherwise the newest is used.",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      const rows = await db.select().from(s.projects).where(and(eq(s.projects.workspaceId, ctx.auth.workspaceId), isNull(s.projects.archivedAt))).orderBy(desc(s.projects.createdAt));
      return { projects: rows.map((p) => ({ id: p.id, name: p.name, domain: p.domain, platforms: p.platforms, cadence: p.cadence, setupState: p.setupState, lastScanAt: p.lastScanAt, nextScanAt: p.nextScanAt, isSample: p.isDemo })) };
    },
  },
  {
    name: "get_analytics_overview",
    method: "GET",
    path: "/analytics/overview",
    description: "Visibility, recommendation rate, citation share and position for the brand and competitors, with numerators, denominators, per-engine and per-topic breakdowns.",
    input: z.object({ rangeDays: Range, platform: z.string().optional(), topic: z.string().optional(), scope: z.enum(["niche", "category"]).optional() }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const ov = await overview(p.id, { rangeDays: i.rangeDays as number, platform: i.platform as string, topic: i.topic as string, scope: i.scope as string });
      return {
        project: { id: p.id, domain: p.domain, isSample: p.isDemo },
        metricDefinitions: METRIC_DEFINITIONS,
        window: ov.window,
        brand: { name: ov.brandName, ...ov.brand },
        leaderboard: ov.leaderboard.map((l) => ({ rank: l.rank, name: l.name, isBrand: l.isBrand, tracked: l.tracked, visibility: l.visibility, recommendation: l.tracked ? l.recommendation : null, citationShare: l.tracked ? l.citationShare : null, prominence: l.prominence, shareOfVoice: l.shareOfVoice, averagePosition: l.averagePosition, visibilityDelta: l.visibilityDelta })),
        scopes: ov.scopes,
        narrowQuestions: ov.narrow,
        providerBreakdown: ov.providerBreakdown.map((x) => ({ platform: x.platform, label: platformInfo(x.platform).label, visibility: x.visibility, citationShare: x.citationShare, prominence: x.prominence, rank: x.rank, averagePosition: x.averagePosition, answerCount: x.answerCount, failed: x.failed, status: x.status, statusReason: x.statusReason })),
        topicRankings: ov.topicRankings.map((t) => ({ topic: t.topic, prompts: t.prompts, answers: t.answers, brandRank: t.brandRank, ranked: t.ranked.map((r) => ({ name: r.name, isBrand: r.isBrand, tracked: r.tracked, visibility: r.visibility })) })),
        trend: ov.trend,
        lastScanAt: p.lastScanAt,
        nextScanAt: p.nextScanAt,
      };
    },
  },
  {
    name: "list_prompt_analytics",
    method: "GET",
    path: "/analytics/prompts",
    description: "Per-prompt numbers: visibility, share of voice, rank, position, citation share and the leading competitor.",
    input: z.object({ rangeDays: Range, ...Paging }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const rows = await promptAnalytics(p.id, { rangeDays: i.rangeDays as number });
      const { slice, pageInfo } = page(rows, Math.min(i.limit as number, 100), i.cursor as string);
      return { prompts: slice, pageInfo };
    },
  },
  {
    name: "list_sources",
    method: "GET",
    path: "/analytics/sources",
    description: "Cited domains with type (owned, competitor, review, community, docs, editorial, social, other), answer counts and shares, plus your own cited pages.",
    input: z.object({ rangeDays: Range, platform: z.string().optional() }),
    run: async (ctx, i) => sourcesAnalytics((await project(ctx)).id, { rangeDays: i.rangeDays as number, platform: i.platform as string }),
  },
  {
    name: "get_brand",
    method: "GET",
    path: "/brand",
    description: "The brand profile: names, aliases, facts, positioning, voice and competitors with their matching rules.",
    input: z.object({}),
    run: async (ctx) => {
      const p = await project(ctx);
      const db = await getDb();
      const [b] = await db.select().from(s.brands).where(eq(s.brands.projectId, p.id));
      const comps = await db.select().from(s.competitors).where(eq(s.competitors.projectId, p.id));
      return { ...b, competitorRoster: comps.map((c) => ({ name: c.name, domain: c.domain, aliases: c.aliases, status: c.status, seenCount: c.seenCount })) };
    },
  },
  {
    name: "update_brand",
    method: "PATCH",
    path: "/brand",
    description: "Update positioning, audience, voice, aliases, facts or notConfusedWith. Stored answers are re-analyzed.",
    write: true,
    input: z.object({
      positioning: z.string().optional(),
      audience: z.string().optional(),
      tone: z.string().optional(),
      contentStyle: z.string().optional(),
      aliases: z.array(z.string()).optional(),
      products: z.array(z.string()).optional(),
      facts: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
      notConfusedWith: z.array(z.object({ name: z.string(), domain: z.string().optional() })).optional(),
    }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const patch = { ...i, notConfusedWith: (i.notConfusedWith as { name: string; domain?: string }[] | undefined)?.map((n) => ({ ...n, source: "user" as const })) };
      if (!patch.notConfusedWith) delete patch.notConfusedWith;
      await updateBrand(p.id, patch);
      return { ok: true };
    },
  },
  {
    name: "add_brand_competitors",
    method: "POST",
    path: "/brand/competitors",
    description: "Track competitors (name, optional domain and aliases). Existing ones are kept; stored answers are re-analyzed.",
    write: true,
    input: z.object({ competitors: z.array(z.object({ name: z.string().min(1), domain: z.string().optional(), aliases: z.array(z.string()).optional() })).min(1).max(20) }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      for (const c of i.competitors as { name: string; domain?: string; aliases?: string[] }[]) await setCompetitor(p.id, { ...c, status: "tracked" });
      return { ok: true };
    },
  },
  {
    name: "remove_brand_competitor",
    method: "DELETE",
    path: "/brand/competitors/{name}",
    description: "Stop comparing against a competitor (it is excluded, not deleted).",
    write: true,
    input: z.object({ name: z.string() }),
    run: async (ctx, i) => {
      await setCompetitor((await project(ctx)).id, { name: i.name as string, status: "excluded" });
      return { ok: true };
    },
  },
  {
    name: "list_prompts",
    method: "GET",
    path: "/prompts",
    description: "Tracked prompts with topic, persona, intent, status and whether they are scored.",
    input: z.object({ status: z.enum(["active", "paused", "archived"]).optional(), ...Paging }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const db = await getDb();
      const rows = await db
        .select({ id: s.prompts.id, text: s.promptVersions.text, version: s.promptVersions.version, topic: s.prompts.topic, persona: s.prompts.persona, intent: s.prompts.intent, status: s.prompts.status, scored: s.prompts.scored, unscoredReason: s.prompts.unscoredReason, createdAt: s.prompts.createdAt })
        .from(s.prompts)
        .innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId))
        .where(and(eq(s.prompts.projectId, p.id), i.status ? eq(s.prompts.status, i.status as "active") : ne(s.prompts.status, "archived")))
        .orderBy(s.prompts.topic, s.prompts.createdAt);
      const { slice, pageInfo } = page(rows, i.limit as number, i.cursor as string);
      return { prompts: slice, pageInfo };
    },
  },
  {
    name: "get_prompt_cap",
    method: "GET",
    path: "/prompts/cap",
    description: "How many prompt slots the plan allows and how many are used.",
    input: z.object({}),
    run: async (ctx) => promptCap((await project(ctx)).id),
  },
  {
    name: "add_prompt",
    method: "POST",
    path: "/prompts",
    description: "Track a buyer question (3-500 characters). Safe to retry: an already tracked text returns existing: true.",
    write: true,
    input: z.object({ text: z.string().min(3).max(500), topic: z.string().optional(), persona: z.enum(["discoverer", "buyer", "evaluator"]).optional(), intent: z.enum(["comparison", "alternatives", "use_case", "purchase", "awareness"]).optional() }),
    run: async (ctx, i) => {
      const [r] = await addPrompts((await project(ctx)).id, [i as never]);
      return r;
    },
  },
  {
    name: "add_prompts_bulk",
    method: "POST",
    path: "/prompts/bulk",
    description: "Track up to 100 prompts at once. The plan's capacity is checked once for the batch.",
    write: true,
    input: z.object({ prompts: z.array(z.object({ text: z.string().min(3).max(500), topic: z.string().optional(), persona: z.enum(["discoverer", "buyer", "evaluator"]).optional(), intent: z.enum(["comparison", "alternatives", "use_case", "purchase", "awareness"]).optional() })).min(1).max(100) }),
    run: async (ctx, i) => ({ results: await addPrompts((await project(ctx)).id, i.prompts as never) }),
  },
  {
    name: "edit_prompt",
    method: "PATCH",
    path: "/prompts/{promptId}",
    description: "Reword a prompt. Creates a new version; earlier answers stay tied to the old wording.",
    write: true,
    input: z.object({ promptId: z.string(), text: z.string().min(3).max(500) }),
    run: async (ctx, i) => editPrompt((await project(ctx)).id, i.promptId as string, i.text as string),
  },
  {
    name: "pause_prompt",
    method: "POST",
    path: "/prompts/{promptId}/pause",
    description: "Pause (paused: true) or resume (paused: false) a prompt.",
    write: true,
    input: z.object({ promptId: z.string(), paused: z.boolean().default(true) }),
    run: async (ctx, i) => {
      await setPromptStatus((await project(ctx)).id, i.promptId as string, i.paused ? "paused" : "active");
      return { id: i.promptId, status: i.paused ? "paused" : "active" };
    },
  },
  {
    name: "remove_prompt",
    method: "DELETE",
    path: "/prompts/{promptId}",
    description: "Stop tracking a prompt. History is kept.",
    write: true,
    input: z.object({ promptId: z.string() }),
    run: async (ctx, i) => {
      await setPromptStatus((await project(ctx)).id, i.promptId as string, "archived");
      return { id: i.promptId, status: "archived" };
    },
  },
  {
    name: "create_visibility_run",
    method: "POST",
    path: "/visibility-runs",
    description: "Start a scan now: every active prompt on every connected engine. 409 while one is running.",
    write: true,
    input: z.object({}),
    run: async (ctx) => createRun((await project(ctx)).id, "api"),
  },
  {
    name: "list_visibility_runs",
    method: "GET",
    path: "/visibility-runs",
    description: "Scans, newest first, with status (complete, partial, failed) and settings.",
    input: z.object({ ...Paging }),
    run: async (ctx, i) => {
      const db = await getDb();
      const rows = await db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.projectId, (await project(ctx)).id)).orderBy(desc(s.visibilityRuns.createdAt));
      const { slice, pageInfo } = page(rows, i.limit as number, i.cursor as string);
      return { runs: slice, pageInfo };
    },
  },
  {
    name: "get_visibility_run",
    method: "GET",
    path: "/visibility-runs/{runId}",
    description: "One scan with progress: answers total, pending and failed, per engine.",
    input: z.object({ runId: z.string() }),
    run: async (ctx, i) => {
      const db = await getDb();
      const [r] = await db.select().from(s.visibilityRuns).where(and(eq(s.visibilityRuns.id, i.runId as string), eq(s.visibilityRuns.projectId, (await project(ctx)).id)));
      if (!r) throw new ApiError(404, "not_found", "No such scan");
      return { ...r, answers: await runProgress(r.id) };
    },
  },
  {
    name: "list_answers",
    method: "GET",
    path: "/answers",
    description: "Stored answers with filters: platform, prompt, company (brand or competitor id), cited (owned or a domain), status (failed), rangeDays.",
    input: z.object({ rangeDays: z.coerce.number().optional(), platform: z.string().optional(), prompt: z.string().optional(), company: z.string().optional(), cited: z.string().optional(), status: z.string().optional(), page: z.coerce.number().optional() }),
    run: async (ctx, i) => {
      const r = await listAnswers((await project(ctx)).id, { ...(i as Record<string, string>), range: i.rangeDays as number, page: i.page as number });
      return { answers: r.rows, total: r.total, page: r.page };
    },
  },
  {
    name: "get_answer",
    method: "GET",
    path: "/answers/{answerId}",
    description: "One answer: full text as returned, labels (mentions with stance and position), citations and the call record.",
    input: z.object({ answerId: z.string() }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const db = await getDb();
      const [a] = await db.select().from(s.answers).where(and(eq(s.answers.id, i.answerId as string), eq(s.answers.projectId, p.id)));
      if (!a) throw new ApiError(404, "not_found", "No such answer");
      const [pv] = await db.select().from(s.promptVersions).where(eq(s.promptVersions.id, a.promptVersionId));
      const mentions = await db.select().from(s.mentions).where(eq(s.mentions.answerId, a.id));
      const citations = await db.select().from(s.citations).where(eq(s.citations.answerId, a.id)).orderBy(s.citations.position);
      return {
        id: a.id,
        runId: a.runId,
        promptId: a.promptId,
        promptText: pv.text,
        platform: a.platform,
        model: a.model,
        status: a.status,
        observedAt: a.observedAt,
        searchPerformed: a.searchPerformed,
        text: a.text,
        error: a.error,
        mentions: mentions.map((m) => ({ company: m.companyName, isBrand: m.isBrand, stance: m.reviewerStance ?? m.stance, listRank: m.listRank, matchedText: m.matchedText, method: m.method, analyzerVersion: m.analyzerVersion })),
        citations: citations.map((c) => ({ position: c.position, url: c.url, domain: c.domain, title: c.title, sourceType: c.sourceType })),
        usage: { inputTokens: a.inputTokens, outputTokens: a.outputTokens, costUsd: a.costUsd, latencyMs: a.latencyMs },
      };
    },
  },
  {
    name: "list_actions",
    method: "GET",
    path: "/actions",
    description: "The Plan: ranked actions (new_page, page_edit, technical, outreach, community), highest priority first, with countsByStatus.",
    input: z.object({ status: z.string().optional(), kind: z.string().optional(), includeSuperseded: z.coerce.boolean().optional(), ...Paging }),
    run: async (ctx, i) => {
      const db = await getDb();
      const all = await db.select().from(s.actions).where(eq(s.actions.projectId, (await project(ctx)).id)).orderBy(s.actions.rank);
      const countsByStatus = all.reduce<Record<string, number>>((m, a) => ((m[a.status] = (m[a.status] ?? 0) + 1), m), {});
      const rows = all.filter((a) => (i.status ? a.status === i.status : i.includeSuperseded || a.status !== "superseded")).filter((a) => !i.kind || a.kind === i.kind);
      const { slice, pageInfo } = page(rows, i.limit as number, i.cursor as string);
      return { actions: slice.map(actionView), countsByStatus, pageInfo };
    },
  },
  {
    name: "get_action",
    method: "GET",
    path: "/actions/{actionId}",
    description: "One action with its evidence, history, any draft or prepared change, and agentPrompt: instructions for your own agent ending with how to report it done.",
    input: z.object({ actionId: z.string() }),
    run: async (ctx, i) => {
      const { p, a } = await ownAction(ctx, i.actionId as string);
      const db = await getDb();
      const [b] = await db.select().from(s.brands).where(eq(s.brands.projectId, p.id));
      const prompts = a.promptIds.length ? await db.select({ text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(inArray(s.prompts.id, a.promptIds)) : [];
      const [history, contents, changes] = await Promise.all([
        db.select().from(s.actionEvents).where(eq(s.actionEvents.actionId, a.id)).orderBy(desc(s.actionEvents.createdAt)),
        db.select({ id: s.content.id, title: s.content.title, state: s.content.state, prUrl: s.content.prUrl }).from(s.content).where(eq(s.content.actionId, a.id)),
        db.select().from(s.siteChanges).where(eq(s.siteChanges.actionId, a.id)),
      ]);
      const gh = await ex.githubDestination(p.id);
      return {
        ...actionView(a),
        draft: a.draft,
        history: history.map((h) => ({ kind: h.kind, actor: h.actor, note: h.note, at: h.createdAt })),
        content: contents,
        siteChanges: changes.map((c) => ({ id: c.id, status: c.status, filePath: c.filePath, summary: c.summary, prUrl: c.prUrl, hunks: c.hunks })),
        agentPrompt: buildAgentPrompt(a, { brandName: b.name, domain: p.domain, positioning: b.positioning, tone: b.tone, facts: b.facts, prompts: prompts.map((x) => x.text), repoHint: gh ? `${gh.dest.owner}/${gh.dest.repo}` : null }),
      };
    },
  },
  {
    name: "create_action_execution",
    method: "POST",
    path: "/actions/{actionId}/executions",
    description:
      "Have Citewise do an action. mode one_shot (default) runs the pipeline: drafts the page (about 65 credits, researched; depth quick for about 45), prepares the code change, or drafts the pitch or reply. mode agent hands it to the Citewise agent and returns runId and chatUrl to follow along.",
    write: true,
    cost: "about 10 to 65 credits",
    input: z.object({ actionId: z.string(), mode: z.enum(["agent", "one_shot"]).default("one_shot"), depth: z.enum(["researched", "quick"]).default("researched") }),
    run: async (ctx, i) => {
      const { p, a } = await ownAction(ctx, i.actionId as string);
      if (i.mode === "agent") {
        const { createThread, sendMessage } = await import("@/lib/chat/agent");
        const { appUrl } = await import("@/lib/notify");
        const tid = await createThread({ workspaceId: ctx.auth.workspaceId, userId: ctx.auth.userId, projectId: p.id, source: "action", actionId: a.id, title: a.title });
        await sendMessage(tid, `Do this plan item end to end, then report it done with complete_action.

Action ${a.id}: ${a.title}
Why: ${a.why}
${a.details.map((d) => `- ${d}`).join("\n")}
Read it with get_action first. Ask before spending more than 65 credits.`);
        await ex.startAction(a.id, `agent:${tid}`).catch(() => {});
        return { status: "started", work: "agent_task", runId: tid, chatUrl: appUrl(`/p/${p.id}/chat/${tid}`) };
      }
      return ex.executeAction(a.id, { mode: i.depth === "quick" ? "one_shot" : "agent", actor: `api:${ctx.auth.userId}` });
    },
  },
  {
    name: "start_action",
    method: "POST",
    path: "/actions/{actionId}/start",
    description: "Mark an action in progress (you or your agent is doing it).",
    write: true,
    input: z.object({ actionId: z.string() }),
    run: async (ctx, i) => {
      await ownAction(ctx, i.actionId as string);
      await ex.startAction(i.actionId as string, `api:${ctx.auth.userId}`);
      return { ok: true };
    },
  },
  {
    name: "complete_action",
    method: "POST",
    path: "/actions/{actionId}/completion",
    description: "Report an action done, optionally with the URL of the finished page or PR. Citewise then checks it once (verified or unverified).",
    write: true,
    input: z.object({ actionId: z.string(), url: z.string().url().optional() }),
    run: async (ctx, i) => {
      await ownAction(ctx, i.actionId as string);
      await ex.completeAction(i.actionId as string, `api:${ctx.auth.userId}`, (i.url as string) ?? null);
      return { status: "done" };
    },
  },
  {
    name: "dismiss_action",
    method: "POST",
    path: "/actions/{actionId}/dismissal",
    description: "Dismiss an action. Restore it with DELETE on the same path.",
    write: true,
    input: z.object({ actionId: z.string(), reason: z.string().optional() }),
    run: async (ctx, i) => {
      await ownAction(ctx, i.actionId as string);
      await ex.dismissAction(i.actionId as string, `api:${ctx.auth.userId}`, i.reason as string);
      return { status: "dismissed" };
    },
  },
  {
    name: "restore_action",
    method: "DELETE",
    path: "/actions/{actionId}/dismissal",
    description: "Restore a dismissed action to suggested.",
    write: true,
    input: z.object({ actionId: z.string() }),
    run: async (ctx, i) => {
      await ownAction(ctx, i.actionId as string);
      await ex.restoreAction(i.actionId as string, `api:${ctx.auth.userId}`);
      return { status: "suggested" };
    },
  },
  {
    name: "report_action_sent",
    method: "POST",
    path: "/actions/{actionId}/sent",
    description: "Mark an outreach pitch as sent.",
    write: true,
    input: z.object({ actionId: z.string() }),
    run: async (ctx, i) => {
      await ownAction(ctx, i.actionId as string);
      await ex.reportSent(i.actionId as string, `api:${ctx.auth.userId}`);
      return { status: "sent" };
    },
  },
  {
    name: "create_site_change_pull_request",
    method: "POST",
    path: "/site-changes/{changeId}/pull-requests",
    description: "Open a pull request for a prepared code change (20 credits, charged only if it opens).",
    write: true,
    input: z.object({ changeId: z.string() }),
    run: async (ctx, i) => {
      const p = await project(ctx);
      const db = await getDb();
      const [c] = await db.select().from(s.siteChanges).where(and(eq(s.siteChanges.id, i.changeId as string), eq(s.siteChanges.projectId, p.id)));
      if (!c) throw new ApiError(404, "not_found", "No such change");
      return ex.openChangePullRequest(c.id, `api:${ctx.auth.userId}`);
    },
  },
  {
    name: "get_research",
    method: "GET",
    path: "/research",
    description: "Whether research is running, how the last run ended, and what Research again would cost now.",
    input: z.object({}),
    run: async (ctx) => {
      const st = await researchState((await project(ctx)).id);
      return { running: st.running ? { id: st.running.id, stage: st.running.stage, startedAt: st.running.startedAt } : null, last: st.last ? { id: st.last.id, status: st.last.status, finishedAt: st.last.finishedAt, error: st.last.error } : null, canRun: st.canRun, cost: st.cost };
    },
  },
  {
    name: "get_research_report",
    method: "GET",
    path: "/research/report",
    description: "What the latest successful research found: answers read, actions proposed, the site audit and topic summary.",
    input: z.object({}),
    run: async (ctx) => {
      const st = await researchState((await project(ctx)).id);
      return { report: st.lastSucceeded?.report ?? null, finishedAt: st.lastSucceeded?.finishedAt ?? null };
    },
  },
  {
    name: "create_research_request",
    method: "POST",
    path: "/research-requests",
    description: "Research again: rewrites the Plan. The first run is free; later runs cost 500 credits, charged only on success.",
    write: true,
    input: z.object({}),
    run: async (ctx) => ({ researchRunId: await startResearch((await project(ctx)).id, "api") }),
  },
  {
    name: "list_content",
    method: "GET",
    path: "/content",
    description: "Drafted pages, newest first.",
    input: z.object({ ...Paging }),
    run: async (ctx, i) => {
      const db = await getDb();
      const rows = await db.select().from(s.content).where(eq(s.content.projectId, (await project(ctx)).id)).orderBy(desc(s.content.updatedAt));
      const { slice, pageInfo } = page(rows, i.limit as number, i.cursor as string);
      return { content: slice, pageInfo };
    },
  },
  {
    name: "get_content",
    method: "GET",
    path: "/content/{contentId}",
    description: "One draft with its current revision's Markdown body and the claims to verify.",
    input: z.object({ contentId: z.string() }),
    run: async (ctx, i) => {
      const db = await getDb();
      const [c] = await db.select().from(s.content).where(and(eq(s.content.id, i.contentId as string), eq(s.content.projectId, (await project(ctx)).id)));
      if (!c) throw new ApiError(404, "not_found", "No such content");
      const [rev] = c.currentRevisionId ? await db.select().from(s.contentRevisions).where(eq(s.contentRevisions.id, c.currentRevisionId)) : [];
      return { ...c, currentRevision: rev ?? null };
    },
  },
  {
    name: "create_content",
    method: "POST",
    path: "/content",
    description: "Store a draft your agent wrote for a new_page action. It becomes the current revision for review in Citewise.",
    write: true,
    input: z.object({ actionId: z.string(), title: z.string().min(3), bodyMarkdown: z.string().min(50) }),
    run: async (ctx, i) => {
      const { p, a } = await ownAction(ctx, i.actionId as string);
      const db = await getDb();
      const cid = id("cnt");
      const rid = id("rev");
      const { slugify } = await import("@/lib/ids");
      await db.insert(s.content).values({ id: cid, projectId: p.id, actionId: a.id, title: i.title as string, slug: slugify(i.title as string), state: "draft", currentRevisionId: rid });
      await db.insert(s.contentRevisions).values({ id: rid, contentId: cid, source: "agent", bodyMarkdown: i.bodyMarkdown as string, frontmatter: { title: i.title as string } });
      await ex.logEvent(a.id, "drafted", `api:${ctx.auth.userId}`, "Draft stored by an agent");
      return { id: cid, revisionId: rid };
    },
  },
  {
    name: "regenerate_content",
    method: "POST",
    path: "/content/{contentId}/regenerations",
    description: "Write a draft again in the background, optionally with an editor's instruction. mode: agent (researched, with a review pass) or one_shot.",
    write: true,
    input: z.object({ contentId: z.string(), instruction: z.string().max(2000).optional(), mode: z.enum(["agent", "one_shot"]).default("one_shot") }),
    run: async (ctx, i) => {
      const db = await getDb();
      const [c] = await db.select().from(s.content).where(and(eq(s.content.id, i.contentId as string), eq(s.content.projectId, (await project(ctx)).id)));
      if (!c) throw new ApiError(404, "not_found", "No such content");
      if (c.state === "writing") throw new ApiError(409, "conflict", "This draft is already being written");
      const { enqueue } = await import("@/lib/jobs/queue");
      await db.update(s.content).set({ state: "writing", updatedAt: new Date() }).where(eq(s.content.id, c.id));
      await enqueue("article", { contentId: c.id, mode: i.mode as string, instruction: (i.instruction as string) ?? undefined }, { maxAttempts: 1 });
      return { id: c.id, state: "writing" };
    },
  },
  {
    name: "get_credits",
    method: "GET",
    path: "/credits",
    description: "Credit balance and recent charges.",
    input: z.object({}),
    run: async (ctx) => ({ balance: await balance(ctx.auth.workspaceId), recentCharges: await recentCharges(ctx.auth.workspaceId) }),
  },
  {
    name: "list_webhooks",
    method: "GET",
    path: "/webhooks",
    description: "Webhooks for this workspace, with signing secrets.",
    input: z.object({}),
    run: async (ctx) => {
      const db = await getDb();
      return { webhooks: await db.select().from(s.webhooks).where(eq(s.webhooks.workspaceId, ctx.auth.workspaceId)) };
    },
  },
  {
    name: "create_webhook",
    method: "POST",
    path: "/webhooks",
    description: "Add a signed webhook (public https URL). Categories: action_required, error, status_update, insight, completion.",
    write: true,
    input: z.object({ name: z.string().default("Webhook"), url: z.string().url(), categories: z.array(z.enum(["action_required", "error", "status_update", "insight", "completion"])).optional() }),
    run: async (ctx, i) => {
      if (!isPublicHttpsUrl(i.url as string)) throw new ApiError(422, "unprocessable", "Use a public https URL. Private, loopback and metadata addresses are refused.");
      const db = await getDb();
      const row = { id: id("whk"), workspaceId: ctx.auth.workspaceId, kind: "custom" as const, name: i.name as string, url: i.url as string, signingSecret: `whsec_${randomHex(24)}`, categories: (i.categories as never) ?? ["action_required", "error", "status_update", "insight", "completion"] };
      await db.insert(s.webhooks).values(row);
      return row;
    },
  },
  {
    name: "delete_webhook",
    method: "DELETE",
    path: "/webhooks/{webhookId}",
    description: "Remove a webhook.",
    write: true,
    input: z.object({ webhookId: z.string() }),
    run: async (ctx, i) => {
      const db = await getDb();
      await db.delete(s.webhooks).where(and(eq(s.webhooks.id, i.webhookId as string), eq(s.webhooks.workspaceId, ctx.auth.workspaceId)));
      return { ok: true };
    },
  },
];

export const OPS: Op[] = [...CORE_OPS.filter((o) => !MORE_OPS.some((m) => m.name === o.name)), ...MORE_OPS];

// The route with the most literal segments wins (/prompts/cap before
// /prompts/{promptId}).
export function matchOp(method: string, path: string): { op: Op; params: Record<string, string> } | null {
  const parts = path.split("/").filter(Boolean);
  let best: { op: Op; params: Record<string, string>; literals: number } | null = null;
  for (const op of OPS) {
    if (op.method !== method) continue;
    const pp = op.path.split("/").filter(Boolean);
    if (pp.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    let literals = 0;
    for (let i = 0; i < pp.length; i++) {
      const m = /^\{(\w+)\}$/.exec(pp[i]);
      if (m) params[m[1]] = decodeURIComponent(parts[i]);
      else if (pp[i] !== parts[i]) ok = false;
      else literals++;
    }
    if (ok && (!best || literals > best.literals)) best = { op, params, literals };
  }
  return best ? { op: best.op, params: best.params } : null;
}
