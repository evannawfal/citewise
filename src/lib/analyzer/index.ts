import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import type { Stance } from "@/db/schema";
import { id, sha256 } from "@/lib/ids";
import { llmAvailable, llmJson } from "@/lib/llm";
import type { BatchRequest } from "@/lib/batch";
import { loadProjectContext, type ProjectContext } from "@/lib/data/context";
import { findMatches, rankCompanies, sentenceAround, type Matchable, type TermMatch } from "./match";
import { classifySource, cleanDomain, domainOf, normalizeUrl, stripTracking } from "./urls";

// a1.4: untracked companies are stored per answer and take list places
export const ANALYZER_VERSION = "a1.4";

const NEG = /\b(avoid|not recommended|don'?t recommend|downside|drawbacks?|complain(t|ts|ed)?|worse|lacks?|lacking|clunky|outdated|thin|overpriced|buggy|frustrat\w*|limited)\b/i;
const POS = /\b(recommend\w*|best|top pick|great|ideal|start with|go with|excellent|solid|popular|worth (a look|considering|trying)|stands out|favou?rite|strong choice|leading)\b/i;

function ruleStance(text: string, m: TermMatch, ranked: boolean): { stance: Stance; reason: string } {
  const sentence = sentenceAround(text, m.start, m.end).text;
  if (NEG.test(sentence)) return { stance: "negative", reason: `Negative wording near the name: "${sentence.slice(0, 160)}"` };
  if (ranked) return { stance: "recommended", reason: "Listed as one of the answer's suggested options" };
  if (POS.test(sentence)) return { stance: "recommended", reason: `Endorsing wording near the name: "${sentence.slice(0, 160)}"` };
  return { stance: "neutral", reason: "Named without a recommendation" };
}

const Enrichment = z.object({
  ambiguous: z.array(z.object({ index: z.number().int(), isCompanyReference: z.boolean() })),
  companies: z.array(z.object({ name: z.string(), stance: z.enum(["recommended", "neutral", "negative"]), reason: z.string() })),
  otherBrands: z.array(z.string()).describe("Other software products or companies the answer names as options, excluding the tracked ones"),
  claims: z.array(
    z.object({
      category: z.enum(["pricing", "features", "availability", "positioning", "other"]),
      claim: z.string().describe("The statement about the tracked brand, quoted or closely paraphrased"),
      expected: z.string().nullable().describe("What the brand facts say instead, or null"),
      explanation: z.string(),
      conflictsWithFacts: z.boolean(),
      confidence: z.number().min(0).max(1),
    }),
  ),
});

type CachedLabels = Omit<z.infer<typeof Enrichment>, "ambiguous"> & { factsHash: string; ambiguity: Record<string, boolean> };

function enrichRequest(ctx: ProjectContext, text: string, prompt: string, named: string[], ambiguous: TermMatch[]) {
  const facts = ctx.brand.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "(none provided)";
  return {
    name: "answer_labels",
    effort: "low" as const,
    system:
      "You label AI assistant answers for a brand-visibility audit. Be literal: judge only what the answer says. " +
      "A company is 'recommended' when the answer advises choosing or seriously considering it (including being listed as a suggested option), " +
      "'negative' when the answer steers the reader away from it or stresses its flaws, otherwise 'neutral'.",
    user: [
      `Buyer question: ${prompt}`,
      `Tracked brand: ${ctx.brand.name} (${ctx.ownedDomain})`,
      `Brand facts supplied by the brand:\n${facts}`,
      `Tracked companies named in the answer: ${named.join(", ") || "(none)"}`,
      ambiguous.length
        ? `Ambiguous matches to confirm (is each a reference to that company?):\n${ambiguous.map((a, i) => `${i}. "${a.text}" as ${a.name}, in: "${sentenceAround(text, a.start, a.end).text}"`).join("\n")}`
        : "Ambiguous matches: none",
      "Tasks: (1) confirm each ambiguous match; (2) give a stance for every tracked company named; (3) list other products named as options; " +
        `(4) list factual claims about ${ctx.brand.name} (pricing, features, availability, positioning) and whether each conflicts with the brand facts. Only flag a conflict when a fact clearly contradicts it.`,
      `Answer:\n"""\n${text.slice(0, 24000)}\n"""`,
    ].join("\n\n"),
    schema: Enrichment,
  };
}

async function enrich(ctx: ProjectContext, text: string, prompt: string, named: string[], ambiguous: TermMatch[], projectId: string) {
  return llmJson({ ...enrichRequest(ctx, text, prompt, named, ambiguous), tier: "label", projectId });
}

// What the model is asked about an answer, and the keys its labels are
// cached under. Shared by the direct call and the batch.
async function labelInputs(answerId: string, ctxIn?: ProjectContext) {
  const db = await getDb();
  const [a] = await db.select().from(s.answers).where(eq(s.answers.id, answerId));
  if (!a || (a.status !== "succeeded" && a.status !== "succeeded_no_citations") || !a.text) return null;
  const ctx = ctxIn ?? (await loadProjectContext(a.projectId));
  const [pv] = await db.select().from(s.promptVersions).where(eq(s.promptVersions.id, a.promptVersionId));
  const text = a.text;
  const matches = findMatches(text, ctx.matchables, ctx.brand.notConfusedWith);
  const ambiguous = matches.filter((m) => m.ambiguous);
  const named = [...new Set(matches.filter((m) => !m.ambiguous).map((m) => m.name))];
  const ambKeys = ambiguous.map((m) => `${m.name}|${sentenceAround(text, m.start, m.end).text}`);
  const factsHash = sha256(JSON.stringify(ctx.brand.facts));
  return { a, ctx, text, prompt: pv?.text ?? "", named, ambiguous, ambKeys, factsHash };
}

async function storeLabels(answerId: string, enrichment: z.infer<typeof Enrichment>, ambKeys: string[], factsHash: string) {
  const db = await getDb();
  const [hit] = await db.select().from(s.analysisCache).where(eq(s.analysisCache.answerId, answerId));
  const cached = hit?.result as CachedLabels | undefined;
  const ambiguity = { ...(cached?.factsHash === factsHash ? cached.ambiguity : {}) };
  enrichment.ambiguous.forEach((x) => ambKeys[x.index] && (ambiguity[ambKeys[x.index]] = x.isCompanyReference));
  // Keep stances for companies labelled earlier that this call did not cover
  const prior = cached?.factsHash === factsHash ? cached.companies.filter((c) => !enrichment.companies.some((e) => e.name.toLowerCase() === c.name.toLowerCase())) : [];
  const result: CachedLabels = { factsHash, companies: [...enrichment.companies, ...prior], otherBrands: enrichment.otherBrands, claims: enrichment.claims, ambiguity };
  await db.insert(s.analysisCache).values({ answerId, result }).onConflictDoUpdate({ target: s.analysisCache.answerId, set: { result, createdAt: new Date() } });
}

// Answers from scheduled scans get rule labels at once and model labels
// from the batch a few hours later: the batch result is stored in the
// cache, and the answer is analyzed again, which now reads it from there.
export const answerLabelBatch = {
  build: async (item: { refId: string }): Promise<BatchRequest | null> => {
    const li = await labelInputs(item.refId);
    if (!li || li.ctx.project.isDemo) return null;
    return { customId: item.refId, ...enrichRequest(li.ctx, li.text, li.prompt, li.named, li.ambiguous) };
  },
  apply: async (item: { refId: string }, out: unknown) => {
    const li = await labelInputs(item.refId);
    if (!li) return;
    await storeLabels(item.refId, out as z.infer<typeof Enrichment>, li.ambKeys, li.factsHash);
    await analyzeAnswer(item.refId, li.ctx);
  },
  fallback: async (item: { refId: string }) => {
    await analyzeAnswer(item.refId);
  },
};

// Price claims like "$29 per month" near the brand that disagree with the
// supplied pricing fact. Used when no analysis model is configured.
function heuristicClaims(ctx: ProjectContext, text: string, brandMatches: TermMatch[]) {
  const priceFact = ctx.brand.facts.find((f) => /price|pricing|cost|plan/i.test(f.label));
  if (!priceFact) return [];
  const factPrices = (priceFact.value.match(/\$\s?\d+(\.\d+)?/g) ?? []).map((p) => p.replace(/\s/g, ""));
  const out: z.infer<typeof Enrichment>["claims"] = [];
  for (const m of brandMatches) {
    const sent = sentenceAround(text, m.start, m.end).text;
    for (const p of sent.match(/\$\s?\d+(\.\d+)?/g) ?? []) {
      const price = p.replace(/\s/g, "");
      if (!factPrices.includes(price)) {
        out.push({ category: "pricing", claim: sent, expected: priceFact.value, explanation: `The answer quotes ${price}; the brand facts say ${priceFact.value}.`, conflictsWithFacts: true, confidence: 0.6 });
      }
    }
  }
  return out;
}

// defer: labels the cache cannot supply go to the batch. cacheOnly: they are
// not requested at all, and the previous model labels stay (for catch-up
// re-analysis after an analyzer change, at no model cost).
export async function analyzeAnswer(answerId: string, ctxIn?: ProjectContext, opts: { defer?: boolean; cacheOnly?: boolean } = {}) {
  const db = await getDb();
  const [a] = await db.select().from(s.answers).where(eq(s.answers.id, answerId));
  if (!a || (a.status !== "succeeded" && a.status !== "succeeded_no_citations")) return;
  const ctx = ctxIn ?? (await loadProjectContext(a.projectId));
  const [pv] = await db.select().from(s.promptVersions).where(eq(s.promptVersions.id, a.promptVersionId));
  const text = a.text ?? "";

  let matches = findMatches(text, ctx.matchables, ctx.brand.notConfusedWith);
  const useModel = llmAvailable() && !ctx.project.isDemo && text.length > 0;
  const ambiguous = matches.filter((m) => m.ambiguous);
  let enrichment: z.infer<typeof Enrichment> | null = null;
  let modelFailed = false;
  // Model labels requested through the batch instead of now
  let deferred = false;
  let knownOthers: string[] | undefined;
  // Labels from the previous analysis: reviewer corrections always carry
  // over, and model labels survive a failed model call instead of being
  // downgraded to rule labels.
  const priorMentions = await db.select().from(s.mentions).where(eq(s.mentions.answerId, a.id));
  const priorFor = (key: string) => priorMentions.find((p) => p.companyKey === key);
  if (useModel) {
    try {
      const named = [...new Set(matches.filter((m) => !m.ambiguous).map((m) => m.name))];
      const ambKeys = ambiguous.map((m) => `${m.name}|${sentenceAround(text, m.start, m.end).text}`);
      const factsHash = sha256(JSON.stringify(ctx.brand.facts));
      const [hit] = await db.select().from(s.analysisCache).where(eq(s.analysisCache.answerId, a.id));
      const cached = hit?.result as CachedLabels | undefined;
      knownOthers = cached?.otherBrands;
      const covers =
        cached &&
        cached.factsHash === factsHash &&
        named.every((n) => cached.companies.some((c) => c.name.toLowerCase() === n.toLowerCase())) &&
        ambKeys.every((k) => k in cached.ambiguity);
      if (covers) {
        // Labels from an earlier run still apply: no model call
        enrichment = { ...cached, ambiguous: ambKeys.map((k, index) => ({ index, isCompanyReference: cached.ambiguity[k] })) };
      } else if (opts.cacheOnly) {
        modelFailed = true;
      } else if (opts.defer) {
        deferred = true;
        await (await import("@/lib/batch")).queueBatchItem("answer_labels", a.projectId, a.id);
      } else {
        enrichment = await enrich(ctx, text, pv?.text ?? "", named, ambiguous, a.projectId);
        await storeLabels(a.id, enrichment, ambKeys, factsHash);
      }
    } catch (e) {
      modelFailed = true;
      console.warn(`[analyzer] model enrichment failed for ${answerId}:`, (e as Error).message);
    }
  }
  // Without new model labels, the previous ones stand until they arrive
  const keepPrior = modelFailed || deferred;
  // Ambiguous matches count only when the model confirms them (now, or in
  // the previous analysis if there are no new labels)
  matches = matches.filter((m) => {
    if (!m.ambiguous) return true;
    if (!enrichment && keepPrior) return priorFor(m.key)?.method === "model";
    const i = ambiguous.indexOf(m);
    return enrichment?.ambiguous.find((x) => x.index === i)?.isCompanyReference === true;
  });

  // Untracked companies become suggested competitors (F03), counted on the
  // first analysis only so re-analysis does not inflate counts. They also
  // take list places: a brand second behind an untracked company is second.
  const others = enrichment?.otherBrands ?? knownOthers ?? ruleOtherBrands(text, matches);
  const otherCompanies = await suggestCompetitors(ctx, others, !a.analyzedVersion);
  const otherMatches = matchOthers(text, otherCompanies, matches);
  const ranks = rankCompanies(text, [...matches, ...otherMatches]);
  const otherRows: (typeof s.otherMentions.$inferInsert)[] = otherCompanies.map((c) => {
    const m = otherMatches.find((x) => x.key === c.id);
    return { id: id("oth"), answerId: a.id, projectId: a.projectId, competitorId: c.id, name: c.name, charStart: m?.start ?? null, listRank: ranks.get(c.id) ?? null, analyzerVersion: ANALYZER_VERSION };
  });

  const firstByKey = new Map<string, TermMatch>();
  for (const m of matches.sort((x, y) => x.start - y.start)) if (!firstByKey.has(m.key)) firstByKey.set(m.key, m);

  const mentionRows: (typeof s.mentions.$inferInsert)[] = [];
  let order = 0;
  for (const [key, m] of firstByKey) {
    order++;
    const listRank = ranks.get(key) ?? null;
    const rule = ruleStance(text, m, listRank != null);
    const prev = priorFor(key);
    const fresh = enrichment?.companies.find((c) => c.name.toLowerCase() === m.name.toLowerCase());
    const model = fresh ?? (keepPrior && prev?.method === "model" ? { stance: prev.stance, reason: prev.stanceReason ?? "" } : undefined);
    mentionRows.push({
      reviewerStance: prev?.reviewerStance ?? null,
      reviewedAt: prev?.reviewedAt ?? null,
      id: id("men"),
      answerId: a.id,
      projectId: a.projectId,
      companyKey: key,
      companyName: m.name,
      isBrand: m.isBrand,
      matchedText: m.text,
      charStart: m.start,
      charEnd: m.end,
      order,
      listRank,
      stance: model?.stance ?? rule.stance,
      stanceReason: model?.reason ?? rule.reason,
      method: model ? "model" : "rule",
      analyzerVersion: ANALYZER_VERSION,
    });
  }

  // Citations come only from the provider's structured citation data (F20)
  const rawCitations = extractStoredCitations(a.raw, a.platform);
  const seen = new Set<string>();
  const citationRows: (typeof s.citations.$inferInsert)[] = [];
  rawCitations.forEach((c) => {
    const normalized = normalizeUrl(c.url);
    if (seen.has(normalized)) return;
    seen.add(normalized);
    const cls = classifySource(c.url, { ownedDomain: ctx.ownedDomain, competitorDomains: ctx.competitorDomains });
    citationRows.push({
      id: id("cit"),
      answerId: a.id,
      projectId: a.projectId,
      url: stripTracking(c.url),
      normalizedUrl: normalized,
      domain: domainOf(c.url),
      title: c.title ?? null,
      position: citationRows.length + 1,
      charStart: c.start ?? null,
      charEnd: c.end ?? null,
      sourceType: cls.type,
      competitorId: cls.competitorId,
      analyzerVersion: ANALYZER_VERSION,
    });
  });

  const brandMatches = matches.filter((m) => m.isBrand);
  // Without new labels the existing flags stay. Claims a reviewer already
  // confirmed or dismissed are not raised again.
  const reviewed = keepPrior
    ? []
    : await db.select({ claim: s.accuracyFlags.claim }).from(s.accuracyFlags).where(and(eq(s.accuracyFlags.answerId, a.id), sql`${s.accuracyFlags.status} <> 'open'`));
  const reviewedSet = new Set(reviewed.map((r) => r.claim.trim().toLowerCase()));
  const claims = keepPrior
    ? []
    : (enrichment ? enrichment.claims.filter((c) => c.conflictsWithFacts) : brandMatches.length ? heuristicClaims(ctx, text, brandMatches) : []).filter(
        (c) => !reviewedSet.has(c.claim.trim().toLowerCase()),
      );

  await db.transaction(async (tx) => {
    await tx.delete(s.mentions).where(eq(s.mentions.answerId, a.id));
    await tx.delete(s.citations).where(eq(s.citations.answerId, a.id));
    await tx.delete(s.otherMentions).where(eq(s.otherMentions.answerId, a.id));
    if (otherRows.length) await tx.insert(s.otherMentions).values(otherRows);
    if (!keepPrior) await tx.delete(s.accuracyFlags).where(and(eq(s.accuracyFlags.answerId, a.id), eq(s.accuracyFlags.status, "open")));
    if (mentionRows.length) await tx.insert(s.mentions).values(mentionRows);
    if (citationRows.length) await tx.insert(s.citations).values(citationRows);
    if (claims.length && brandMatches.length) {
      await tx.insert(s.accuracyFlags).values(
        claims.map((c) => ({
          id: id("acc"),
          projectId: a.projectId,
          answerId: a.id,
          category: c.category,
          claim: c.claim,
          expected: c.expected,
          explanation: c.explanation,
          confidence: c.confidence,
          analyzerVersion: ANALYZER_VERSION,
        })),
      );
    }
    await tx.update(s.answers).set({ analyzedVersion: ANALYZER_VERSION }).where(eq(s.answers.id, a.id));
  });
}

// Where each untracked company first appears. Plain lowercase words are left
// out ("notion", "monday"), as are spans a tracked company already holds.
function matchOthers(text: string, companies: { id: string; name: string; aliases: string[]; domain: string | null }[], tracked: TermMatch[]): TermMatch[] {
  if (!companies.length) return [];
  const ms: Matchable[] = companies.map((c) => ({ key: c.id, name: c.name, isBrand: false, terms: [c.name, ...c.aliases, c.domain ? cleanDomain(c.domain) : ""].filter(Boolean), exclusions: [] }));
  return findMatches(text, ms).filter((m) => !m.ambiguous && !tracked.some((t) => m.start < t.end && t.start < m.end));
}

// Bold names and list-item leads that are not tracked companies.
function ruleOtherBrands(text: string, matches: TermMatch[]): string[] {
  const out = new Set<string>();
  const known = new Set(matches.map((m) => m.text.toLowerCase()));
  for (const m of text.matchAll(/\*\*([A-Z][\w&.' -]{1,40}?)\*\*/g)) {
    const name = m[1].trim().replace(/[:.]$/, "");
    if (!known.has(name.toLowerCase()) && name.split(" ").length <= 3) out.add(name);
  }
  return [...out];
}

// Returns the untracked companies the answer names (suggested, not
// excluded), with their rows created if new.
async function suggestCompetitors(ctx: ProjectContext, names: string[], count: boolean) {
  if (!names.length) return [];
  const db = await getDb();
  const brandTerms = new Set(ctx.matchables.flatMap((m) => m.terms.map((t) => t.toLowerCase())));
  const kept: string[] = [];
  for (const raw of names.slice(0, 12)) {
    const name = raw.trim();
    if (!name || name.length > 60 || brandTerms.has(name.toLowerCase()) || kept.some((k) => k.toLowerCase() === name.toLowerCase())) continue;
    kept.push(name);
    const existing = ctx.competitors.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (count && existing.status !== "tracked") await db.update(s.competitors).set({ seenCount: sql`${s.competitors.seenCount} + 1` }).where(eq(s.competitors.id, existing.id));
      continue;
    }
    const insert = db.insert(s.competitors).values({ id: id("cmp"), projectId: ctx.project.id, name, status: "suggested", seenCount: 1, source: "answers" });
    if (count) await insert.onConflictDoUpdate({ target: [s.competitors.projectId, s.competitors.name], set: { seenCount: sql`${s.competitors.seenCount} + 1` } });
    else await insert.onConflictDoNothing();
  }
  if (!kept.length) return [];
  const rows = await db
    .select({ id: s.competitors.id, name: s.competitors.name, aliases: s.competitors.aliases, domain: s.competitors.domain, status: s.competitors.status })
    .from(s.competitors)
    .where(and(eq(s.competitors.projectId, ctx.project.id), inArray(sql`lower(${s.competitors.name})`, kept.map((k) => k.toLowerCase()))));
  return rows.filter((r) => r.status === "suggested");
}

// After an analyzer change, bring stored answers up to date from cached
// labels only, a bounded number per tick. No model calls.
export async function reanalyzeStale(limit = 300) {
  const db = await getDb();
  const rows = await db
    .select({ id: s.answers.id, projectId: s.answers.projectId })
    .from(s.answers)
    .where(and(inArray(s.answers.status, ["succeeded", "succeeded_no_citations"]), isNotNull(s.answers.analyzedVersion), ne(s.answers.analyzedVersion, ANALYZER_VERSION)))
    .limit(limit);
  const ctxs = new Map<string, ProjectContext>();
  for (const r of rows) {
    let ctx = ctxs.get(r.projectId);
    if (!ctx) ctxs.set(r.projectId, (ctx = await loadProjectContext(r.projectId)));
    await analyzeAnswer(r.id, ctx, { cacheOnly: true }).catch((e) => console.warn(`[reanalyze] ${r.id}:`, (e as Error).message));
  }
  return rows.length;
}

export type StoredCitation = { url: string; title?: string | null; start?: number | null; end?: number | null };

// Citations are saved inside the raw response record under _citations so the
// analyzer can be re-run on stored data at no API cost.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function extractStoredCitations(raw: unknown, _platform: string): StoredCitation[] {
  const r = raw as { _citations?: StoredCitation[] } | null;
  return r?._citations ?? [];
}

// After a brand or competitor change. Matching is redone at once; answers that
// need new model labels wait for the batch and keep their old ones until then.
export async function reanalyzeProject(projectId: string) {
  const db = await getDb();
  const ctx = await loadProjectContext(projectId);
  const rows = await db
    .select({ id: s.answers.id })
    .from(s.answers)
    .where(and(eq(s.answers.projectId, projectId), inArray(s.answers.status, ["succeeded", "succeeded_no_citations"])));
  const defer = (await import("@/lib/batch")).batchEnabled();
  for (const r of rows) await analyzeAnswer(r.id, ctx, { defer });
  return rows.length;
}
