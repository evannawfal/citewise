import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { enqueue } from "@/lib/jobs/queue";
import { llmAvailable, llmJson } from "@/lib/llm";
import { loadProjectContext } from "@/lib/data/context";
import { dataForSeoConfigured, dfs } from "@/lib/providers/dataforseo";

// Researched prompt suggestions. Buyers ask assistants in their own words,
// which rarely match a marketer's keyword list, so suggestions start from
// real phrasing: Search Console questions, Google's People Also Ask, threads
// where someone asks for a recommendation, and topics where only rivals are
// named. A model rewrites them as a buyer would type them into ChatGPT, and
// anything too close to a tracked prompt is dropped.

type Seed = { text: string; source: "search_console" | "people_also_ask" | "threads" | "answers"; note: string };

const tokens = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
export function similarity(a: string, b: string) {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const t of x) if (y.has(t)) n++;
  return n / (x.size + y.size - n);
}

const QUESTION = /^(how|what|which|who|why|where|when|is|are|can|should|does|do|best|top)\b|\?$/i;

export async function startSuggestions(projectId: string, requested = 10, opts: { enqueueJob?: boolean } = {}) {
  const db = await getDb();
  const [running] = await db.select().from(s.promptSuggestionRuns).where(and(eq(s.promptSuggestionRuns.projectId, projectId), inArray(s.promptSuggestionRuns.status, ["queued", "running"])));
  if (running) return running.id;
  const rid = id("psr");
  await db.insert(s.promptSuggestionRuns).values({ id: rid, projectId, status: "queued", requested: Math.min(50, Math.max(1, requested)) });
  if (opts.enqueueJob !== false) await enqueue("suggest_prompts", { runId: rid }, { maxAttempts: 1 });
  return rid;
}

export async function cancelSuggestions(projectId: string) {
  const db = await getDb();
  await db.update(s.promptSuggestionRuns).set({ status: "failed", reason: "Cancelled", finishedAt: new Date() }).where(and(eq(s.promptSuggestionRuns.projectId, projectId), inArray(s.promptSuggestionRuns.status, ["queued", "running"])));
}

async function gatherSeeds(projectId: string): Promise<Seed[]> {
  const db = await getDb();
  const ctx = await loadProjectContext(projectId);
  const seeds: Seed[] = [];
  const gsc = await db.select().from(s.searchQueries).where(and(eq(s.searchQueries.projectId, projectId), eq(s.searchQueries.isQuestion, true))).orderBy(desc(s.searchQueries.impressions)).limit(40);
  for (const q of gsc) seeds.push({ text: q.query, source: "search_console", note: `Search Console: "${q.query}", ${q.impressions.toLocaleString()} impressions` });
  const threads = await db
    .select({ title: s.socialPosts.title, community: s.socialPosts.community })
    .from(s.socialPosts)
    .where(and(eq(s.socialPosts.projectId, projectId), eq(s.socialPosts.intent, "asking_for_recommendation")))
    .orderBy(desc(s.socialPosts.publishedAt))
    .limit(30);
  for (const t of threads) if (t.title) seeds.push({ text: t.title, source: "threads", note: `Asked on ${t.community}: "${t.title.slice(0, 100)}"` });
  // Topics where rivals are named and the brand is not
  const topics = [...new Set((await db.select({ topic: s.prompts.topic }).from(s.prompts).where(and(eq(s.prompts.projectId, projectId), ne(s.prompts.status, "archived")))).map((r) => r.topic))];
  if (dataForSeoConfigured() && !ctx.project.isDemo) {
    const keywords = [...topics.slice(0, 4), ...ctx.tracked.slice(0, 2).map((c) => `${c.name} alternatives`)];
    for (const k of keywords) {
      try {
        const r = await dfs<{ items?: { type: string; items?: { title?: string }[] }[] }>("/v3/serp/google/organic/live/advanced", [{ keyword: k, language_code: (ctx.project.locale.split("-")[0] || "en").toLowerCase(), location_name: ctx.project.market, depth: 10, resolve_poisoned_results: false }], 60_000);
        for (const it of r.tasks?.[0]?.result?.[0]?.items ?? []) if (it.type === "people_also_ask") for (const q of it.items ?? []) if (q.title) seeds.push({ text: q.title, source: "people_also_ask", note: `People Also Ask for "${k}"` });
      } catch (e) {
        console.warn("[suggestions] People Also Ask skipped:", (e as Error).message);
      }
    }
  }
  return seeds;
}

const Out = z.object({
  prompts: z.array(
    z.object({
      text: z.string().describe("How a buyer would ask an AI assistant, 8 to 25 words, without the brand's name"),
      topic: z.string(),
      persona: z.enum(["discoverer", "buyer", "evaluator"]),
      intent: z.enum(["comparison", "alternatives", "use_case", "purchase", "awareness"]),
      seedIndex: z.number().describe("Index of the seed it came from, or -1 if from the company description"),
    }),
  ),
});

export async function runSuggestions(runId: string) {
  const db = await getDb();
  const [run] = await db.select().from(s.promptSuggestionRuns).where(eq(s.promptSuggestionRuns.id, runId));
  if (!run || (run.status !== "queued" && run.status !== "running")) return run ?? null;
  await db.update(s.promptSuggestionRuns).set({ status: "running", startedAt: new Date() }).where(eq(s.promptSuggestionRuns.id, runId));
  try {
    const ctx = await loadProjectContext(run.projectId);
    const seeds = await gatherSeeds(run.projectId);
    const existing = [
      ...(await db.select({ text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(eq(s.prompts.projectId, run.projectId))).map((r) => r.text),
      ...(await db.select({ text: s.promptSuggestions.text }).from(s.promptSuggestions).where(and(eq(s.promptSuggestions.projectId, run.projectId), ne(s.promptSuggestions.status, "dismissed")))).map((r) => r.text),
    ];
    const topics = [...new Set((await db.select({ topic: s.prompts.topic }).from(s.prompts).where(eq(s.prompts.projectId, run.projectId))).map((r) => r.topic))];
    let candidates: { text: string; topic: string; persona: "discoverer" | "buyer" | "evaluator"; intent: "comparison" | "alternatives" | "use_case" | "purchase" | "awareness"; reason: string; source: string }[] = [];
    if (llmAvailable() && !ctx.project.isDemo) {
      const out = await llmJson({
        name: "prompt_suggestions",
        tier: "smart",
        effort: "low",
        system:
          "You suggest questions that buyers ask AI assistants before choosing a product. Rewrite each seed the way a person would type it into ChatGPT: a full sentence with their situation, not a keyword. Never include the company's own name. Prefer seeds with buying intent. Reuse the existing topic names where they fit.",
        user: `Company: ${ctx.brand.name} (${ctx.ownedDomain}). ${ctx.brand.positioning ?? ctx.project.description ?? ""}\nAudience: ${ctx.brand.audience ?? "unknown"}\nCompetitors: ${ctx.tracked.map((c) => c.name).join(", ")}\nTopics: ${topics.join(", ")}\n\nSeeds:\n${seeds.map((x, i) => `[${i}] ${x.text}`).join("\n") || "(none; use the company description)"}\n\nSuggest ${run.requested + 5}.`,
        schema: Out,
        projectId: run.projectId,
      });
      candidates = out.prompts.map((p) => ({ ...p, reason: seeds[p.seedIndex]?.note ?? "From the company description", source: seeds[p.seedIndex]?.source ?? "site" }));
    } else {
      candidates = seeds.filter((x) => QUESTION.test(x.text.trim())).map((x) => ({ text: x.text.replace(/\s+/g, " ").trim(), topic: topics[0] ?? "General", persona: "discoverer" as const, intent: /\b(vs|alternative|compare)\b/i.test(x.text) ? ("comparison" as const) : ("awareness" as const), reason: x.note, source: x.source }));
    }
    const brand = ctx.brand.name.toLowerCase();
    const kept: typeof candidates = [];
    for (const c of candidates) {
      if (c.text.length < 8 || c.text.length > 300 || c.text.toLowerCase().includes(brand)) continue;
      if ([...existing, ...kept.map((k) => k.text)].some((e) => similarity(e, c.text) >= 0.6)) continue;
      kept.push(c);
      if (kept.length >= run.requested) break;
    }
    if (kept.length) await db.insert(s.promptSuggestions).values(kept.map((k) => ({ id: id("sug"), projectId: run.projectId, text: k.text, topic: k.topic, persona: k.persona, intent: k.intent, reason: k.reason })));
    const bySource: Record<string, number> = {};
    for (const k of kept) bySource[k.source] = (bySource[k.source] ?? 0) + 1;
    await db.update(s.promptSuggestionRuns).set({ status: "done", added: kept.length, sources: bySource, finishedAt: new Date(), reason: seeds.length ? null : "No search, thread or People Also Ask data yet; suggestions came from the company description." }).where(eq(s.promptSuggestionRuns.id, runId));
    return { ...run, added: kept.length };
  } catch (e) {
    await db.update(s.promptSuggestionRuns).set({ status: "failed", reason: (e as Error).message.slice(0, 300), finishedAt: new Date() }).where(eq(s.promptSuggestionRuns.id, runId));
    throw e;
  }
}
