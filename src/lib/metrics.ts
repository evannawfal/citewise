import { and, count, desc, eq, gte, inArray, lt, max, ne } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { PlatformId, PromptScope, SourceType } from "@/db/schema";
import { loadProjectContext } from "@/lib/data/context";

// Definitions shown in the UI and API next to every number (NF04).
export const METRIC_DEFINITIONS = {
  inScope: "In-scope answers: successful answers to unbranded (scored) prompts in the window. Failed calls are excluded, never counted as absences.",
  visibility: "Visibility: share of in-scope answers that name the company.",
  recommendation: "Recommendation rate: share of in-scope answers that advise choosing or considering the company.",
  citationShare: "Citation share: share of in-scope answers with citation data that cite at least one URL on the company's domain.",
  prominence:
    "Prominence: each in-scope answer scores 1 when the company comes first, 1/2 when second, 1/n at place n, and 0 when it is not named, averaged over all in-scope answers. Place is the list position, or the order of first mention when the answer has no list. Companies you do not track take places too.",
  position: "Average place: mean place in the answers that name the company. It leaves out the answers that do not, so read it next to visibility. Lower is better.",
  coverage: "Question coverage: share of scored prompts where the company is named in a majority of that prompt's answers.",
  shareOfVoice: "Share of voice: the company's mentions as a share of all company mentions in the same answers, tracked or not.",
  rank: "Rank: place by visibility among every company the answers name, including ones you do not track.",
  scope:
    "Niche questions are written from your own site and positioning. Category questions are written from the product category alone. The category score weights each question by the log of its monthly searches when that is known.",
};

export type Fraction = { num: number; den: number; pct: number | null };
const frac = (num: number, den: number): Fraction => ({ num, den, pct: den ? (num / den) * 100 : null });

export type Filters = { rangeDays: number; platform?: string | null; topic?: string | null; persona?: string | null; runId?: string | null; scope?: string | null };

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
  scope: PromptScope;
  demand: number | null;
};

type Mention = typeof s.mentions.$inferSelect;
type Other = typeof s.otherMentions.$inferSelect;

const effectiveStance = (m: Mention) => (m.reviewerStance && m.reviewerStance !== "not_a_mention" ? m.reviewerStance : m.stance);
const counts = (m: Mention) => m.reviewerStance !== "not_a_mention";

async function loadWindow(projectId: string, from: Date, to: Date, f: Filters) {
  const db = await getDb();
  const conds = [eq(s.answers.projectId, projectId), gte(s.answers.observedAt, from), lt(s.answers.observedAt, to), ne(s.prompts.status, "archived")];
  if (f.platform) conds.push(eq(s.answers.platform, f.platform as PlatformId));
  if (f.topic) conds.push(eq(s.prompts.topic, f.topic));
  if (f.persona) conds.push(eq(s.prompts.persona, f.persona as never));
  if (f.scope) conds.push(eq(s.prompts.scope, f.scope as PromptScope));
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
      scope: s.prompts.scope,
      demand: s.prompts.demand,
    })
    .from(s.answers)
    .innerJoin(s.prompts, eq(s.prompts.id, s.answers.promptId))
    .where(and(...conds));
  const ok = rows.filter((r) => r.status === "succeeded" || r.status === "succeeded_no_citations");
  const ids = ok.map((r) => r.id);
  const [mentions, others, citations] = ids.length
    ? await Promise.all([
        chunked(ids, (c) => db.select().from(s.mentions).where(inArray(s.mentions.answerId, c))),
        chunked(ids, (c) => db.select().from(s.otherMentions).where(inArray(s.otherMentions.answerId, c))),
        chunked(ids, (c) => db.select().from(s.citations).where(inArray(s.citations.answerId, c))),
      ])
    : [[], [], []];
  return { rows, ok, mentions, others, citations };
}

async function chunked<T>(ids: string[], fn: (c: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 1000) out.push(...(await fn(ids.slice(i, i + 1000))));
  return out;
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

// Each company's place in one answer: list position when the answer ranks a
// list, else the order of first mention; unlisted companies come after the
// listed ones. Tracked and untracked companies share the same places.
export function placesFor(ms: Mention[], os: Other[], allowed: (key: string) => boolean): Map<string, number> {
  const seen = new Map<string, { listRank: number | null; at: number }>();
  for (const m of ms) if (counts(m) && allowed(m.companyKey) && !seen.has(m.companyKey)) seen.set(m.companyKey, { listRank: m.listRank, at: m.charStart });
  for (const o of os) if (allowed(o.competitorId) && !seen.has(o.competitorId)) seen.set(o.competitorId, { listRank: o.listRank, at: o.charStart ?? Number.MAX_SAFE_INTEGER });
  const all = [...seen.entries()];
  const listed = all.filter(([, v]) => v.listRank != null).sort((a, b) => a[1].listRank! - b[1].listRank! || a[1].at - b[1].at);
  const rest = all.filter(([, v]) => v.listRank == null).sort((a, b) => a[1].at - b[1].at);
  const out = new Map<string, number>();
  listed.forEach(([k], i) => out.set(k, i + 1));
  rest.forEach(([k], i) => out.set(k, listed.length + i + 1));
  return out;
}

type Win = Awaited<ReturnType<typeof loadWindow>>;

function indexWindow(w: Win, allowed: (key: string) => boolean) {
  const byAnswer = group(w.mentions, (m) => m.answerId);
  const othersByAnswer = group(w.others, (o) => o.answerId);
  const citesByAnswer = group(w.citations, (c) => c.answerId);
  const statusById = new Map(w.ok.map((r) => [r.id, r.status]));
  const places = new Map(w.ok.map((r) => [r.id, placesFor(byAnswer.get(r.id) ?? [], othersByAnswer.get(r.id) ?? [], allowed)]));
  return { byAnswer, citesByAnswer, statusById, places };
}
type Indexed = ReturnType<typeof indexWindow>;

type Agg = { named: number; rec: number; cited: number; placeSum: number; prom: number; wNamed: number };

// One pass over a set of answers, for every company at once.
export function aggregate(rows: Row[], X: Indexed, weight: (r: Row) => number = () => 1) {
  const agg = new Map<string, Agg>();
  const get = (k: string) => {
    let a = agg.get(k);
    if (!a) agg.set(k, (a = { named: 0, rec: 0, cited: 0, placeSum: 0, prom: 0, wNamed: 0 }));
    return a;
  };
  let withCitations = 0;
  let wSum = 0;
  for (const r of rows) {
    const w = weight(r);
    wSum += w;
    for (const [k, place] of X.places.get(r.id) ?? []) {
      const a = get(k);
      a.named++;
      a.placeSum += place;
      a.prom += 1 / place;
      a.wNamed += w;
    }
    for (const m of X.byAnswer.get(r.id) ?? []) if (counts(m) && effectiveStance(m) === "recommended") get(m.companyKey).rec++;
    if (X.statusById.get(r.id) === "succeeded") {
      withCitations++;
      const keys = new Set((X.citesByAnswer.get(r.id) ?? []).map((c) => (c.sourceType === "owned" ? "brand" : c.competitorId)).filter((k): k is string => !!k));
      for (const k of keys) get(k).cited++;
    }
  }
  const total = [...agg.values()].reduce((t, a) => t + a.named, 0);
  return { agg, n: rows.length, withCitations, wSum, total };
}
type Aggregate = ReturnType<typeof aggregate>;

function statsOf(key: string, A: Aggregate, labelled = true) {
  const a = A.agg.get(key) ?? { named: 0, rec: 0, cited: 0, placeSum: 0, prom: 0, wNamed: 0 };
  return {
    visibility: frac(a.named, A.n),
    // Untracked companies get no stance labels or domain, so these are blank
    recommendation: labelled ? frac(a.rec, A.n) : frac(0, 0),
    citationShare: labelled ? frac(a.cited, A.withCitations) : frac(0, 0),
    prominence: A.n ? (a.prom / A.n) * 100 : null,
    weightedVisibility: A.wSum ? (a.wNamed / A.wSum) * 100 : null,
    shareOfVoice: frac(a.named, A.total),
    averagePosition: a.named ? a.placeSum / a.named : null,
    positionSamples: a.named,
    mentions: a.named,
  };
}

// Rank by visibility among every company named, with ties sharing a place
function rankOf(key: string, A: Aggregate) {
  if (!A.n) return null;
  const mine = A.agg.get(key)?.named ?? 0;
  let ahead = 0;
  for (const [k, a] of A.agg) if (k !== key && a.named > mine) ahead++;
  return ahead + 1;
}

const byNamed = (A: Aggregate) => [...A.agg.entries()].filter(([, a]) => a.named > 0).sort((a, b) => b[1].named - a[1].named);

// Search demand weight: log scale, so one huge head term does not drown the
// rest. A question with no demand data counts as 1, the same as zero searches.
export const demandWeight = (demand: number | null) => (demand != null && demand > 0 ? Math.log10(demand + 10) : 1);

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
  const trackedKeys = new Set(companies.map((c) => c.key));
  const suggestedKeys = new Set(ctx.competitors.filter((c) => c.status === "suggested").map((c) => c.id));
  const allowed = (k: string) => trackedKeys.has(k) || suggestedKeys.has(k);

  const C = indexWindow(cur, allowed);
  const P = prev ? indexWindow(prev, allowed) : null;
  const inScope = cur.ok.filter((r) => r.scored);
  const prevInScope = prev?.ok.filter((r) => r.scored) ?? [];
  const A = aggregate(inScope, C);
  const PA = P ? aggregate(prevInScope, P) : null;
  const hasPrior = prevInScope.length > 0;

  const pctDelta = (a: number | null, b: number | null) => (a != null && b != null && hasPrior ? a - b : null);
  const delta = (key: string, field: "visibility" | "citationShare" | "recommendation") => pctDelta(statsOf(key, A)[field].pct, PA ? statsOf(key, PA)[field].pct : null);

  // Leaderboard: the brand, every tracked company, and the untracked ones the
  // answers name most. Ranks count every company named, shown or not.
  const untrackedTop = byNamed(A)
    .filter(([k]) => suggestedKeys.has(k))
    .slice(0, 6)
    .map(([k]) => ({ key: k, name: ctx.nameOf(k), domain: "", isBrand: false }));
  const board = [...companies.map((c) => ({ ...c, tracked: true })), ...untrackedTop.map((c) => ({ ...c, tracked: false }))];
  const ranked = board
    .map((c) => ({ ...c, ...statsOf(c.key, A, c.tracked), visibilityDelta: delta(c.key, "visibility"), rank: rankOf(c.key, A) }))
    .sort((a, b) => (b.visibility.pct ?? -1) - (a.visibility.pct ?? -1) || (a.isBrand ? -1 : b.isBrand ? 1 : 0));

  // Question coverage: prompts where the brand is named in a majority of answers
  const byPrompt = group(inScope, (r) => r.promptId);
  let covered = 0;
  let firstOn = 0;
  for (const [, rs] of byPrompt) {
    const named = rs.filter((r) => C.places.get(r.id)?.has("brand")).length;
    if (named * 2 > rs.length) covered++;
    if (named > 0 && rankOf("brand", aggregate(rs, C)) === 1) firstOn++;
  }

  // Trend: daily visibility per tracked company
  const days = group(inScope, (r) => dayKey(r.observedAt!));
  const trend = [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, rs]) => {
      const point: Record<string, number | string> = { date, answers: rs.length };
      for (const c of companies) {
        const named = rs.filter((r) => C.places.get(r.id)?.has(c.key)).length;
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
    const rs = inScope.filter((r) => r.platform === p);
    const PAg = aggregate(rs, C);
    const st = statsOf("brand", PAg);
    const lr = latestRunAnswers.filter((a) => a.platform === p);
    const failedN = lr.filter((a) => a.status === "failed").length;
    const failureRate = lr.length ? failedN / lr.length : 0;
    const status: "active" | "pending" | "degraded" = !rs.length && !lr.length ? "pending" : failureRate > 0.5 ? "degraded" : "active";
    return {
      platform: p,
      ...st,
      rank: rankOf("brand", PAg),
      answerCount: cur.rows.filter((r) => r.platform === p).length,
      inScope: rs.length,
      failed: cur.rows.filter((r) => r.platform === p && r.status === "failed").length,
      status,
      statusReason: status === "degraded" ? `${failedN} of ${lr.length} calls failed in the latest scan: ${lr.find((a) => a.error)?.error?.slice(0, 140) ?? ""}` : null,
    };
  });

  // Topic rankings, among every company named
  const topicGroups = group(inScope, (r) => r.topic);
  const topicRankings = [...topicGroups.entries()]
    .map(([topic, rs]) => {
      const T = aggregate(rs, C);
      const top = byNamed(T).slice(0, 5).map(([k]) => k);
      const keys = top.includes("brand") ? top : [...top, "brand"];
      const ranked = keys.map((k) => ({ key: k, name: ctx.nameOf(k), isBrand: k === "brand", tracked: trackedKeys.has(k), visibility: statsOf(k, T).visibility }));
      return { topic, prompts: new Set(rs.map((r) => r.promptId)).size, answers: rs.length, ranked, brandRank: rankOf("brand", T) ?? 0 };
    })
    .sort((a, b) => b.answers - a.answers);

  // Intent split (F07): commercial vs awareness
  const intents = [...group(inScope, (r) => r.intent).entries()].map(([intent, rs]) => ({
    intent,
    visibility: frac(rs.filter((r) => C.places.get(r.id)?.has("brand")).length, rs.length),
  }));

  // Niche vs category. Category answers are weighted by search demand.
  const scopeStats = (scope: PromptScope) => {
    const rs = inScope.filter((r) => r.scope === scope);
    const SA = aggregate(rs, C, scope === "category" ? (r) => demandWeight(r.demand) : undefined);
    const st = statsOf("brand", SA);
    const lead = byNamed(SA)[0];
    const promptIds = new Set(rs.map((r) => r.promptId));
    return {
      prompts: promptIds.size,
      answers: rs.length,
      visibility: st.visibility,
      weightedVisibility: scope === "category" ? st.weightedVisibility : null,
      prominence: st.prominence,
      shareOfVoice: st.shareOfVoice,
      rank: rankOf("brand", SA),
      leader: lead ? { key: lead[0], name: ctx.nameOf(lead[0]), isBrand: lead[0] === "brand", tracked: trackedKeys.has(lead[0]), visibility: frac(lead[1].named, SA.n) } : null,
      withDemand: new Set(rs.filter((r) => r.demand != null).map((r) => r.promptId)).size,
    };
  };
  const scopes = { niche: scopeStats("niche"), category: scopeStats("category") };

  // First on nearly every question, and almost no category questions: the
  // questions are probably close to the company's own wording.
  const narrow =
    byPrompt.size >= 5 && firstOn / byPrompt.size >= 0.8 && scopes.category.prompts / byPrompt.size < 0.2
      ? { firstOn, of: byPrompt.size, categoryPrompts: scopes.category.prompts }
      : null;

  const brand = statsOf("brand", A);
  const pb = PA ? statsOf("brand", PA) : null;
  return {
    project: ctx.project,
    brandName: ctx.brand.name,
    category: ctx.brand.category ?? null,
    companies,
    window: { from, to: now, rangeDays: f.rangeDays, answerCount: cur.rows.length, succeeded: cur.ok.length, failed: cur.rows.filter((r) => r.status === "failed").length, inScope: inScope.length, hasPrior },
    brand: {
      ...brand,
      visibilityDelta: delta("brand", "visibility"),
      citationShareDelta: delta("brand", "citationShare"),
      recommendationDelta: delta("brand", "recommendation"),
      prominenceDelta: pctDelta(brand.prominence, pb?.prominence ?? null),
      positionDelta: brand.averagePosition != null && pb?.averagePosition != null && hasPrior ? brand.averagePosition - pb.averagePosition : null,
      coverage: frac(covered, byPrompt.size),
      rank: rankOf("brand", A),
      companiesNamed: byNamed(A).length,
    },
    leaderboard: ranked,
    trend,
    providerBreakdown,
    topicRankings,
    intents,
    scopes,
    narrow,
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
  const trackedKeys = new Set(["brand", ...ctx.tracked.map((c) => c.id)]);
  const suggestedKeys = new Set(ctx.competitors.filter((c) => c.status === "suggested").map((c) => c.id));
  const X = indexWindow(w, (k) => trackedKeys.has(k) || suggestedKeys.has(k));
  const prompts = await db
    .select({
      id: s.prompts.id,
      topic: s.prompts.topic,
      persona: s.prompts.persona,
      intent: s.prompts.intent,
      status: s.prompts.status,
      scored: s.prompts.scored,
      unscoredReason: s.prompts.unscoredReason,
      createdAt: s.prompts.createdAt,
      text: s.promptVersions.text,
      version: s.promptVersions.version,
      source: s.prompts.source,
      scope: s.prompts.scope,
      demand: s.prompts.demand,
      demandKeyword: s.prompts.demandKeyword,
      demandSource: s.prompts.demandSource,
    })
    .from(s.prompts)
    .leftJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId))
    .where(and(eq(s.prompts.projectId, projectId), ne(s.prompts.status, "archived")));
  const okByPrompt = group(w.ok, (r) => r.promptId);
  return prompts.map((p) => {
    const rs = okByPrompt.get(p.id) ?? [];
    const failed = w.rows.filter((r) => r.promptId === p.id && r.status === "failed").length;
    const A = aggregate(rs, X);
    const st = statsOf("brand", A);
    const lead = byNamed(A).find(([k]) => k !== "brand");
    return {
      ...p,
      executions: rs.length,
      failed,
      visibility: st.visibility,
      shareOfVoice: st.shareOfVoice,
      prominence: st.prominence,
      visibilityRank: rankOf("brand", A),
      averagePosition: st.averagePosition,
      citationShare: st.citationShare,
      leader: lead ? { name: ctx.nameOf(lead[0]), tracked: trackedKeys.has(lead[0]), visibility: frac(lead[1].named, rs.length) } : null,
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
