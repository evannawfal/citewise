import { and, desc, eq, ne } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { gapi } from "@/lib/google";
import { similarity } from "@/lib/services/suggestions";

// Google Search Console: the queries people type into Google, their clicks,
// impressions and position. Question-shaped queries feed prompt suggestions,
// and each query is matched to the tracked prompt closest to it, so search
// demand sits next to AI visibility for the same question.

const W = "https://www.googleapis.com/webmasters/v3";
const QUESTION = /^(how|what|which|who|why|where|when|is|are|can|should|does|do|best|top)\b|\?$/i;

export async function listSites(connectionId: string) {
  const r = await gapi<{ siteEntry?: { siteUrl: string; permissionLevel: string }[] }>(connectionId, `${W}/sites`);
  return (r.siteEntry ?? []).filter((x) => x.permissionLevel !== "siteUnverifiedUser");
}

export async function connectSite(projectId: string, connectionId: string, siteUrl: string) {
  const db = await getDb();
  await db.insert(s.searchConsoleSites).values({ projectId, connectionId, siteUrl }).onConflictDoUpdate({ target: s.searchConsoleSites.projectId, set: { connectionId, siteUrl, syncError: null } });
}

const day = (d: Date) => d.toISOString().slice(0, 10);

export async function syncSearchConsole(projectId: string) {
  const db = await getDb();
  const [site] = await db.select().from(s.searchConsoleSites).where(eq(s.searchConsoleSites.projectId, projectId));
  if (!site) return { rows: 0 };
  // Search Console data settles after about three days
  const end = new Date(Date.now() - 3 * 86_400_000);
  const start = new Date(end.getTime() - 27 * 86_400_000);
  try {
    const r = await gapi<{ rows?: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[] }>(site.connectionId, `${W}/sites/${encodeURIComponent(site.siteUrl)}/searchAnalytics/query`, {
      method: "POST",
      body: JSON.stringify({ startDate: day(start), endDate: day(end), dimensions: ["query", "page"], rowLimit: 5000 }),
    });
    const byQuery = new Map<string, { clicks: number; impressions: number; posSum: number; page: string; pageImpr: number }>();
    for (const row of r.rows ?? []) {
      const [q, page] = row.keys;
      const cur = byQuery.get(q) ?? { clicks: 0, impressions: 0, posSum: 0, page, pageImpr: 0 };
      cur.clicks += row.clicks;
      cur.impressions += row.impressions;
      cur.posSum += row.position * row.impressions;
      if (row.impressions > cur.pageImpr) {
        cur.page = page;
        cur.pageImpr = row.impressions;
      }
      byQuery.set(q, cur);
    }
    const prompts = await db.select({ id: s.prompts.id, text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(and(eq(s.prompts.projectId, projectId), ne(s.prompts.status, "archived")));
    const rows = [...byQuery.entries()]
      .sort((a, b) => b[1].impressions - a[1].impressions)
      .slice(0, 2000)
      .map(([query, v]) => {
        const best = prompts.map((p) => ({ p, sim: similarity(p.text, query) })).sort((a, b) => b.sim - a.sim)[0];
        return {
          id: id("sq"),
          projectId,
          query,
          page: v.page,
          clicks: v.clicks,
          impressions: v.impressions,
          ctr: v.impressions ? v.clicks / v.impressions : 0,
          position: v.impressions ? v.posSum / v.impressions : 0,
          periodStart: day(start),
          periodEnd: day(end),
          isQuestion: QUESTION.test(query.trim()) || query.split(/\s+/).length >= 6,
          promptId: best && best.sim >= 0.4 ? best.p.id : null,
        };
      });
    await db.transaction(async (tx) => {
      await tx.delete(s.searchQueries).where(eq(s.searchQueries.projectId, projectId));
      for (let i = 0; i < rows.length; i += 500) if (rows.slice(i, i + 500).length) await tx.insert(s.searchQueries).values(rows.slice(i, i + 500));
    });
    await db.update(s.searchConsoleSites).set({ lastSyncAt: new Date(), syncError: null }).where(eq(s.searchConsoleSites.projectId, projectId));
    return { rows: rows.length };
  } catch (e) {
    await db.update(s.searchConsoleSites).set({ syncError: (e as Error).message.slice(0, 300) }).where(eq(s.searchConsoleSites.projectId, projectId));
    throw e;
  }
}

export async function topQueries(projectId: string, f: { questionsOnly?: boolean; limit?: number } = {}) {
  const db = await getDb();
  return db
    .select()
    .from(s.searchQueries)
    .where(and(eq(s.searchQueries.projectId, projectId), f.questionsOnly ? eq(s.searchQueries.isQuestion, true) : undefined))
    .orderBy(desc(s.searchQueries.impressions))
    .limit(f.limit ?? 200);
}

export async function syncDueSearchConsole() {
  const db = await getDb();
  const sites = await db.select().from(s.searchConsoleSites);
  for (const site of sites) if (!site.lastSyncAt || Date.now() - site.lastSyncAt.getTime() > 24 * 3_600_000) await syncSearchConsole(site.projectId).catch((e) => console.warn("[gsc]", (e as Error).message));
}
