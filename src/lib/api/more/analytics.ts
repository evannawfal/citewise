import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { overview, sourcesAnalytics } from "@/lib/metrics";
import { setCompetitor } from "@/lib/services/projects";
import { project, page, Range, Paging, Flag, type Op } from "../common";

// Analytics and brand settings.

export const ANALYTICS_OPS: Op[] = [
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
    input: z.object({ questionsOnly: Flag.optional(), ...Paging }),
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
];
