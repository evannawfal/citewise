import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { ApiError, project, type Op } from "../common";
import { ownPost, ownWorkflow, ownRun } from "./shared";

// Social monitoring, workflows and slideshows.

export const AUTOMATION_OPS: Op[] = [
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
