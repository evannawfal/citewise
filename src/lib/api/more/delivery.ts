import { resolveEngineModel } from "@/lib/engine-models";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import type { NotificationCategory } from "@/db/schema";
import { promptCap } from "@/lib/services/prompts";
import * as ex from "@/lib/actions/execute";
import * as dlv from "@/lib/content/delivery";
import { ApiError, project, ownAction, page, Paging, Flag, type Op } from "../common";
import { CATEGORY, CHANNEL } from "./shared";

// Publishing destinations, actions and site changes, and agent connect.

export const DELIVERY_OPS: Op[] = [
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
      return { id: p.id, name: p.name, domain: p.domain, status: p.setupState, setup: { state: p.setupState, reason: p.setupReason }, platforms: p.platforms, engineModels: p.isDemo ? {} : Object.fromEntries(p.platforms.map((x) => [x, resolveEngineModel(x, p.engineModels)])), cadence: p.cadence, locale: p.locale, lastScanAt: p.lastScanAt, nextScanAt: p.nextScanAt, prompts: await promptCap(p.id), createdAt: p.createdAt };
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
    input: z.object({ prompts: z.coerce.number().optional(), cadence: z.enum(["weekly", "every_other_day", "daily"]).optional(), credits: z.coerce.number().optional(), claude: Flag.optional() }),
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
        quote: { ...q, answersPerMonth: answersPerMonth(q), monthlyUsd: pr.monthly },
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
];
