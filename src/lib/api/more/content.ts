import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import * as ex from "@/lib/actions/execute";
import * as opp from "@/lib/content/opportunities";
import * as dlv from "@/lib/content/delivery";
import { ApiError, project, ownAction, Flag, type Op } from "../common";
import { actor, ownContent } from "./shared";

// Content opportunities and drafts.

export const CONTENT_OPS: Op[] = [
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
    input: z.object({ contentId: z.string(), destinationId: z.string(), withdraw: Flag.optional() }),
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
];
