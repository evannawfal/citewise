import { and, count, desc, eq, gte, inArray, lt, max, ne } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { PlatformId, SourceType } from "@/db/schema";
import { loadProjectContext } from "@/lib/data/context";

// Definitions shown in the UI and API next to every number (NF04).
export const METRIC_DEFINITIONS = {
  inScope: "In-scope answers: successful answers to unbranded (scored) prompts in the window. Failed calls are excluded, never counted as absences.",
  visibility: "Visibility: share of in-scope answers that name the company.",
  recommendation: "Recommendation rate: share of in-scope answers that advise choosing or considering the company.",
  citationShare: "Citation share: share of in-scope answers with citation data that cite at least one URL on the company's domain.",
  position: "Average position: mean place in the answer's ranked list, when the company leads a list item. Lower is better.",
  coverage: "Question coverage: share of scored prompts where the company is named in a majority of that prompt's answers.",
  shareOfVoice: "Share of voice: the company's mentions as a share of all tracked-company mentions in the same answers.",
};

export type Fraction = { num: number; den: number; pct: number | null };
const frac = (num: number, den: number): Fraction => ({ num, den, pct: den ? (num / den) * 100 : null });

export type Filters = { rangeDays: number; platform?: string | null; topic?: string | null; persona?: string | null; runId?: string | null };

type Row = {
  id: string;
  promptId: string;
  platform: PlatformId;
  status: string;
  observedAt: Date | null;
  topic: string;
  persona: string;
  intent: string;
  scored: boolean;
};

async function loadWindow(projectId: string, from: Date, to: Date, f: Filters) {
  const db = await getDb();
  const conds = [eq(s.answers.projectId, projectId), gte(s.answers.observedAt, from), lt(s.answers.observedAt, to), ne(s.prompts.status, "archived")];
  if (f.platform) conds.push(eq(s.answers.platform, f.platform as PlatformId));
  if (f.topic) conds.push(eq(s.prompts.topic, f.topic));
  if (f.persona) conds.push(eq(s.prompts.persona, f.persona as never));
  if (f.runId) conds.push(eq(s.answers.runId, f.runId));
  const rows: Row[] = await db
    .select({
      id: s.answers.id,
      promptId: s.answers.promptId,
      platform: s.answers.platform,
      status: s.answers.status,
      observedAt: s.answers.observedAt,
      topic: s.prompts.topic,
      persona: s.prompts.persona,
      intent: s.prompts.intent,
      scored: s.prompts.scored,
    })
    .from(s.answers)
    .innerJoin(s.prompts, eq(s.prompts.id, s.answers.promptId))
    .where(and(...conds));
  const ok = rows.filter((r) => r.status === "succeeded" || r.status === "succeeded_no_citations");
  const ids = ok.map((r) => r.id);
  const mentions = ids.length ? await chunked(ids, (c) => db.select().from(s.mentions).where(inArray(s.mentions.answerId, c))) : [];
  const citations = ids.length ? await chunked(ids, (c) => db.select().from(s.citations).where(inArray(s.citations.answerId, c))) : [];
  return { rows, ok, mentions, citations };
}

async function chunked<T>(ids: string[], fn: (c: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 1000) out.push(...(await fn(ids.slice(i, i + 1000))));
  return out;
}

type Mention = typeof s.mentions.$inferSelect;
type Citation = typeof s.citations.$inferSelect;

const effectiveStance = (m: Mention) => (m.reviewerStance && m.reviewerStance !== "not_a_mention" ? m.reviewerStance : m.stance);
const counts = (m: Mention) => m.reviewerStance !== "not_a_mention";

function brandStats(
  key: string,
  domainKeyCitations: (c: Citation) => boolean,
  inScope: Row[],
  byAnswer: Map<string, Mention[]>,
  citesByAnswer: Map<string, Citation[]>,
  statusById: Map<string, string>,
) {
  let mentioned = 0;
  let recommended = 0;
  let cited = 0;
  let withCitations = 0;
  const positions: number[] = [];
  for (const r of inScope) {
    const m = (byAnswer.get(r.id) ?? []).find((x) => x.companyKey === key && counts(x));
    if (m) {
      mentioned++;
      if (effectiveStance(m) === "recommended") recommended++;
      if (m.listRank != null) positions.push(m.listRank);
    }
    if (statusById.get(r.id) === "succeeded") {
      withCitations++;
      if ((citesByAnswer.get(r.id) ?? []).some(domainKeyCitations)) cited++;
    }
  }
  return {
    visibility: frac(mentioned, inScope.length),
    recommendation: frac(recommended, inScope.length),
    citationShare: frac(cited, withCitations),
    averagePosition: positions.length ? positions.reduce((a, b) => a + b, 0) / positions.length : null,
    positionSamples: positions.length,
    mentions: mentioned,
  };
}

function group<T, K>(xs: T[], k: (x: T) => K) {
  const m = new Map<K, T[]>();
  for (const x of xs) {
    const key = k(x);
    const arr = m.get(key);
    if (arr) arr.push(x);
    else m.set(key, [x]);
  }
  return m;
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

// The overview for the chat agent's prompt and the fast path, kept until
// the project's labels change: a new scan adds mentions, and re-analysis
// replaces them with new ids, so the count and highest id move either way.
const overviewCache = new Map<string, { key: string; at: number; value: Awaited<ReturnType<typeof overview>> }>();

export async function cachedOverview(projectId: string, rangeDays: number) {
  const db = await getDb();
  const [fp] = await db.select({ n: count(), top: max(s.mentions.id), reviewed: count(s.mentions.reviewerStance) }).from(s.mentions).where(eq(s.mentions.projectId, projectId));
  const day = new Date().toISOString().slice(0, 10);
  const key = `${fp?.n}:${fp?.top}:${fp?.reviewed}:${day}`;
  const name = `${projectId}:${rangeDays}`;
  const hit = overviewCache.get(name);
  if (hit && hit.key === key && Date.now() - hit.at < 6 * 3_600_000) return hit.value;
  const value = await overview(projectId, { rangeDays });
  overviewCache.set(name, { key, at: Date.now(), value });
  if (overviewCache.size > 500) overviewCache.delete(overviewCache.keys().next().value!);
  return value;
}

export async function overview(projectId: string, f: Filters) {
  const ctx = await loadProjectContext(projectId);
  const db = await getDb();
  const now = new Date();
  const from = f.runId ? new Date(0) : new Date(now.getTime() - f.rangeDays * 86_400_000);
  const prevFrom = new Date(from.getTime() - f.rangeDays * 86_400_000);
  const cur = await loadWindow(projectId, from, now, f);
  const prev = f.runId ? null : await loadWindow(projectId, prevFrom, from, f);

  const companies = [
    { key: "brand", name: ctx.brand.name, domain: ctx.ownedDomain, isBrand: true },
    ...ctx.tracked.map((c) => ({ key: c.id, name: c.name, domain: c.domain ?? "", isBrand: false })),
  ];
  const citeMatcher = (key: string) => (c: Citation) => (key === "brand" ? c.sourceType === "owned" : c.competitorId === key);

  const build = (w: Awaited<ReturnType<typeof loadWindow>>) => {
    const inScope = w.ok.filter((r) => r.scored);
    const byAnswer = group(w.mentions, (m) => m.answerId);
    const citesByAnswer = group(w.citations, (c) => c.answerId);
    const statusById = new Map(w.ok.map((r) => [r.id, r.status]));
    const stats = new Map(companies.map((c) => [c.key, brandStats(c.key, citeMatcher(c.key), inScope, byAnswer, citesByAnswer, statusById)]));
    return { inScope, byAnswer, citesByAnswer, statusById, stats };
  };
  const C = build(cur);
  const P = prev ? build(prev) : null;

  const delta = (key: string, field: "visibility" | "citationShare" | "recommendation") => {
    const a = C.stats.get(key)![field].pct;
    const b = P?.stats.get(key)?.[field].pct ?? null;
    return a != null && b != null && (P?.inScope.length ?? 0) > 0 ? a - b : null;
  };
  const posDelta = (key: string) => {
    const a = C.stats.get(key)!.averagePosition;
    const b = P?.stats.get(key)?.averagePosition ?? null;
    return a != null && b != null ? a - b : null;
  };

  const leaderboard = companies
    .map((c) => {
      const st = C.stats.get(c.key)!;
      return { ...c, ...st, visibilityDelta: delta(c.key, "visibility") };
    })
    .sort((a, b) => (b.visibility.pct ?? -1) - (a.visibility.pct ?? -1));
  let lastPct: number | null = null;
  let lastRank = 0;
  const ranked = leaderboard.map((e, i) => {
    if (e.visibility.pct !== lastPct) lastRank = i + 1;
    lastPct = e.visibility.pct;
    return { ...e, rank: e.visibility.den ? lastRank : null };
  });

  // Question coverage: prompts where the brand is named in a majority of answers
  const byPrompt = group(C.inScope, (r) => r.promptId);
  let covered = 0;
  for (const [, rs] of byPrompt) {
    const named = rs.filter((r) => (C.byAnswer.get(r.id) ?? []).some((m) => m.isBrand && counts(m))).length;
    if (named * 2 > rs.length) covered++;
  }

  // Trend: daily visibility per company
  const days = group(C.inScope, (r) => dayKey(r.observedAt!));
  const trend = [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, rs]) => {
      const point: Record<string, number | string> = { date, answers: rs.length };
      for (const c of companies) {
        const named = rs.filter((r) => (C.byAnswer.get(r.id) ?? []).some((m) => m.companyKey === c.key && counts(m))).length;
        point[c.key] = Math.round((named / rs.length) * 1000) / 10;
      }
      return point;
    });

  // Provider breakdown
  const [latestRun] = await db
    .select()
    .from(s.visibilityRuns)
    .where(eq(s.visibilityRuns.projectId, projectId))
    .orderBy(desc(s.visibilityRuns.createdAt))
    .limit(1);
  const latestRunAnswers = latestRun
    ? await db.select({ platform: s.answers.platform, status: s.answers.status, error: s.answers.error }).from(s.answers).where(eq(s.answers.runId, latestRun.id))
    : [];
  const platforms = [...new Set([...ctx.project.platforms, ...cur.rows.map((r) => r.platform)])];
  const providerBreakdown = platforms.map((p) => {
    const rs = C.inScope.filter((r) => r.platform === p);
    const st = brandStats("brand", citeMatcher("brand"), rs, C.byAnswer, C.citesByAnswer, C.statusById);
    const lr = latestRunAnswers.filter((a) => a.platform === p);
    const failedN = lr.filter((a) => a.status === "failed").length;
    const failureRate = lr.length ? failedN / lr.length : 0;
    const status: "active" | "pending" | "degraded" = !rs.length && !lr.length ? "pending" : failureRate > 0.5 ? "degraded" : "active";
    return {
      platform: p,
      ...st,
      answerCount: cur.rows.filter((r) => r.platform === p).length,
      inScope: rs.length,
      failed: cur.rows.filter((r) => r.platform === p && r.status === "failed").length,
      status,
      statusReason: status === "degraded" ? `${failedN} of ${lr.length} calls failed in the latest scan: ${lr.find((a) => a.error)?.error?.slice(0, 140) ?? ""}` : null,
    };
  });

  // Topic rankings
  const topicGroups = group(C.inScope, (r) => r.topic);
  const topicRankings = [...topicGroups.entries()]
    .map(([topic, rs]) => {
      const ranked = companies
        .map((c) => ({
          key: c.key,
          name: c.name,
          isBrand: c.isBrand,
          visibility: frac(rs.filter((r) => (C.byAnswer.get(r.id) ?? []).some((m) => m.companyKey === c.key && counts(m))).length, rs.length),
        }))
        .sort((a, b) => (b.visibility.pct ?? 0) - (a.visibility.pct ?? 0));
      const brandRank = ranked.findIndex((x) => x.isBrand) + 1;
      return { topic, prompts: new Set(rs.map((r) => r.promptId)).size, answers: rs.length, ranked, brandRank };
    })
    .sort((a, b) => b.answers - a.answers);

  // Intent split (F07): commercial vs awareness
  const intents = [...group(C.inScope, (r) => r.intent).entries()].map(([intent, rs]) => ({
    intent,
    visibility: frac(rs.filter((r) => (C.byAnswer.get(r.id) ?? []).some((m) => m.isBrand && counts(m))).length, rs.length),
  }));

  const brand = C.stats.get("brand")!;
  return {
    project: ctx.project,
    brandName: ctx.brand.name,
    companies,
    window: { from, to: now, rangeDays: f.rangeDays, answerCount: cur.rows.length, succeeded: cur.ok.length, failed: cur.rows.filter((r) => r.status === "failed").length, inScope: C.inScope.length, hasPrior: (P?.inScope.length ?? 0) > 0 },
    brand: {
      ...brand,
      visibilityDelta: delta("brand", "visibility"),
      citationShareDelta: delta("brand", "citationShare"),
      recommendationDelta: delta("brand", "recommendation"),
      positionDelta: posDelta("brand"),
      coverage: frac(covered, byPrompt.size),
      rank: ranked.find((r) => r.isBrand)?.rank ?? null,
    },
    leaderboard: ranked,
    trend,
    providerBreakdown,
    topicRankings,
    intents,
    latestRun: latestRun ?? null,
    promptsMeasured: byPrompt.size,
  };
}

export type Overview = Awaited<ReturnType<typeof overview>>;

export async function promptAnalytics(projectId: string, f: Filters) {
  const ctx = await loadProjectContext(projectId);
  const db = await getDb();
  const now = new Date();
  const from = new Date(now.getTime() - f.rangeDays * 86_400_000);
  const w = await loadWindow(projectId, from, now, f);
  const byAnswer = group(w.mentions, (m) => m.answerId);
  const cites = group(w.citations, (c) => c.answerId);
  const prompts = await db
    .select({ id: s.prompts.id, topic: s.prompts.topic, persona: s.prompts.persona, intent: s.prompts.intent, status: s.prompts.status, scored: s.prompts.scored, unscoredReason: s.prompts.unscoredReason, createdAt: s.prompts.createdAt, text: s.promptVersions.text, version: s.promptVersions.version, source: s.prompts.source })
    .from(s.prompts)
    .leftJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId))
    .where(and(eq(s.prompts.projectId, projectId), ne(s.prompts.status, "archived")));
  const keys = ["brand", ...ctx.tracked.map((c) => c.id)];
  return prompts.map((p) => {
    const rs = w.ok.filter((r) => r.promptId === p.id);
    const failed = w.rows.filter((r) => r.promptId === p.id && r.status === "failed").length;
    const per = keys.map((k) => ({
      key: k,
      name: ctx.nameOf(k),
      n: rs.filter((r) => (byAnswer.get(r.id) ?? []).some((m) => m.companyKey === k && counts(m))).length,
    }));
    per.sort((a, b) => b.n - a.n);
    const brandN = per.find((x) => x.key === "brand")!.n;
    const totalMentions = per.reduce((t, x) => t + x.n, 0);
    const positions = rs.flatMap((r) => (byAnswer.get(r.id) ?? []).filter((m) => m.isBrand && m.listRank != null).map((m) => m.listRank!));
    const withCites = rs.filter((r) => r.status === "succeeded");
    const ownCited = withCites.filter((r) => (cites.get(r.id) ?? []).some((c) => c.sourceType === "owned")).length;
    const leader = per.find((x) => x.key !== "brand" && x.n > 0) ?? null;
    return {
      ...p,
      executions: rs.length,
      failed,
      visibility: frac(brandN, rs.length),
      shareOfVoice: frac(brandN, totalMentions),
      visibilityRank: rs.length ? per.findIndex((x) => x.key === "brand") + 1 : null,
      averagePosition: positions.length ? positions.reduce((a, b) => a + b, 0) / positions.length : null,
      citationShare: frac(ownCited, withCites.length),
      leader: leader ? { name: leader.name, visibility: frac(leader.n, rs.length) } : null,
      lastObservedAt: rs.reduce<Date | null>((m, r) => (r.observedAt && (!m || r.observedAt > m) ? r.observedAt : m), null),
    };
  });
}

export async function sourcesAnalytics(projectId: string, f: Filters) {
  const ctx = await loadProjectContext(projectId);
  const now = new Date();
  const from = new Date(now.getTime() - f.rangeDays * 86_400_000);
  const w = await loadWindow(projectId, from, now, f);
  const withCitationData = w.ok.filter((r) => r.status === "succeeded").length;
  const noCitationData = w.ok.filter((r) => r.status === "succeeded_no_citations").length;
  const totalUrls = w.citations.length;
  const byDomain = group(w.citations, (c) => c.domain);
  const domains = [...byDomain.entries()]
    .map(([domain, cs]) => {
      const answers = new Set(cs.map((c) => c.answerId)).size;
      const type = cs[0].sourceType as SourceType;
      return {
        domain,
        type,
        competitor: cs[0].competitorId ? ctx.nameOf(cs[0].competitorId) : null,
        citations: cs.length,
        answers,
        answerShare: frac(answers, withCitationData),
        urlShare: frac(cs.length, totalUrls),
        topUrls: [...group(cs, (c) => c.normalizedUrl).entries()]
          .map(([url, us]) => ({ url, title: us[0].title, count: us.length }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5),
      };
    })
    .sort((a, b) => b.citations - a.citations);
  const byType = [...group(w.citations, (c) => c.sourceType).entries()]
    .map(([type, cs]) => ({ type: type as SourceType, citations: cs.length, share: frac(cs.length, totalUrls) }))
    .sort((a, b) => b.citations - a.citations);
  const owned = w.citations.filter((c) => c.sourceType === "owned");
  const ownedPages = [...group(owned, (c) => c.normalizedUrl).entries()]
    .map(([url, cs]) => ({ url, title: cs[0].title, citations: cs.length, answers: new Set(cs.map((c) => c.answerId)).size }))
    .sort((a, b) => b.citations - a.citations);
  return { domains, byType, ownedPages, totalUrls, withCitationData, noCitationData, answers: w.ok.length };
}
