import { and, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { llmAvailable, llmJson } from "@/lib/llm";
import { loadProjectContext } from "@/lib/data/context";
import { dataForSeoConfigured, dfs } from "@/lib/providers/dataforseo";
import { VendorAccountError } from "@/lib/providers/types";
import { similarity } from "./suggestions";

// Category questions. Niche questions are written from the company's own
// site, so they use its wording and most companies come first on them.
// Category questions are written from the plain product category alone:
// no homepage, no positioning, no product or company names. They are the
// questions anyone shopping the category asks, and show who AIs name for
// the category as a whole.

export const CategoryPrompt = z.object({
  text: z.string().describe("How a buyer would ask an AI assistant, 6 to 25 words, naming no company or product"),
  topic: z.string(),
  persona: z.enum(["discoverer", "buyer", "evaluator"]),
  intent: z.enum(["comparison", "alternatives", "use_case", "purchase", "awareness"]),
  keyword: z.string().describe("The 2 to 5 word search term behind the question, as typed into Google, for search volume lookup"),
});
const CategoryOut = z.object({ prompts: z.array(CategoryPrompt) });
export type CategoryPromptT = z.infer<typeof CategoryPrompt>;

const CATEGORY_SYSTEM =
  "You write the broad questions people ask ChatGPT or Gemini when shopping a product category. You are given only the category and the market. " +
  "Write what a typical buyer asks before they know any vendor: best options, how to choose, what it costs, comparisons of types, the most common use cases. " +
  "Do not narrow the questions to any one vendor's selling points, and never name a company or product. Cover the head questions first, then common segments " +
  "(company size, industry, budget). Group them into 3 to 6 topics. Give each question the short search term behind it.";

export async function writeCategoryPrompts(input: { category: string; market: string; audience?: string | null; count: number; existing?: string[]; projectId?: string }): Promise<CategoryPromptT[]> {
  const out = await llmJson({
    name: "category_prompts",
    tier: "fast",
    effort: "low",
    system: CATEGORY_SYSTEM,
    user: `Category: ${input.category}\nMarket: ${input.market}${input.audience ? `\nTypical buyers: ${input.audience}` : ""}\nNumber of questions: ${input.count}${input.existing?.length ? `\n\nAlready tracked (do not repeat):\n${input.existing.slice(0, 80).map((t) => `- ${t}`).join("\n")}` : ""}`,
    schema: CategoryOut,
    projectId: input.projectId,
    maxOutputTokens: 8000,
  });
  const kept: CategoryPromptT[] = [];
  for (const p of out.prompts) {
    const t = p.text.trim();
    if (t.length < 6 || t.length > 300) continue;
    if ([...(input.existing ?? []), ...kept.map((k) => k.text)].some((e) => similarity(e, t) >= 0.6)) continue;
    kept.push({ ...p, text: t, keyword: p.keyword.trim().toLowerCase() });
    if (kept.length >= input.count) break;
  }
  return kept;
}

const CategoryName = z.object({ category: z.string().describe("2 to 5 words, the generic product category a buyer would search for, e.g. 'invoicing software' or 'CRM for small business'") });

// The category is set at onboarding or in Settings; older projects get one
// inferred from their positioning, once.
export async function ensureCategory(projectId: string) {
  const ctx = await loadProjectContext(projectId);
  if (ctx.brand.category?.trim()) return ctx.brand.category.trim();
  if (!llmAvailable()) return null;
  const out = await llmJson({
    name: "category_name",
    tier: "fast",
    effort: "low",
    system: "Name the generic product category this company sells in, the way a buyer would search for it. No company names, no slogans, no differentiators.",
    user: `Company: ${ctx.brand.name}\nPositioning: ${ctx.brand.positioning ?? ctx.project.description ?? "(none)"}\nAudience: ${ctx.brand.audience ?? "(unknown)"}`,
    schema: CategoryName,
    projectId,
  });
  const category = out.category.trim();
  const db = await getDb();
  await db.update(s.brands).set({ category }).where(and(eq(s.brands.projectId, projectId), isNull(s.brands.category)));
  return category;
}

// Category questions go to the suggestion queue, like every other suggestion,
// so the tracked baseline never changes without approval.
export async function suggestCategoryPrompts(projectId: string, count = 15) {
  const ctx = await loadProjectContext(projectId);
  if (ctx.project.isDemo) throw new Error("The sample project cannot write new questions.");
  if (!llmAvailable()) throw new Error("No analysis model is configured. Add category questions by hand, or set OPENAI_API_KEY.");
  const category = await ensureCategory(projectId);
  if (!category) throw new Error("Set the product category in Settings first.");
  const db = await getDb();
  const existing = [
    ...(await db.select({ text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(eq(s.prompts.projectId, projectId))).map((r) => r.text),
    ...(await db.select({ text: s.promptSuggestions.text }).from(s.promptSuggestions).where(and(eq(s.promptSuggestions.projectId, projectId), ne(s.promptSuggestions.status, "dismissed")))).map((r) => r.text),
  ];
  const names = ctx.matchables.flatMap((m) => m.terms.map((t) => t.toLowerCase()));
  const prompts = (await writeCategoryPrompts({ category, market: ctx.project.market, audience: ctx.brand.audience, count, existing, projectId })).filter(
    (p) => !names.some((n) => n.length > 2 && p.text.toLowerCase().includes(n)),
  );
  if (prompts.length)
    await db.insert(s.promptSuggestions).values(
      prompts.map((p) => ({ id: id("sug"), projectId, text: p.text, topic: p.topic, persona: p.persona, intent: p.intent, scope: "category" as const, keyword: p.keyword, reason: `Category question, written from "${category}" alone` })),
    );
  return prompts.length;
}

// ---------------------------------------------------------------------------
// Search demand. Each category question carries a short search term; its
// monthly Google searches weight the question in the category score. With no
// DataForSEO login, Search Console impressions of the queries matched to the
// prompt stand in (they only count searches where the site already showed).
// ---------------------------------------------------------------------------

const STALE_DAYS = 30;

export async function measureDemand(projectId: string) {
  const db = await getDb();
  const ctx = await loadProjectContext(projectId);
  if (ctx.project.isDemo) return 0;
  const stale = new Date(Date.now() - STALE_DAYS * 86_400_000);
  const due = await db
    .select({ id: s.prompts.id, keyword: s.prompts.demandKeyword })
    .from(s.prompts)
    .where(and(eq(s.prompts.projectId, projectId), ne(s.prompts.status, "archived"), eq(s.prompts.scope, "category"), or(isNull(s.prompts.demandAt), lt(s.prompts.demandAt, stale))));
  if (!due.length) return 0;
  const now = new Date();
  const measured = await lookupDemand(projectId, ctx.project.market, ctx.project.locale, due, now);
  // Questions with no data are checked again in a month, not every tick
  await db
    .update(s.prompts)
    .set({ demandAt: now })
    .where(and(inArray(s.prompts.id, due.map((d) => d.id)), or(isNull(s.prompts.demandAt), lt(s.prompts.demandAt, stale))));
  return measured;
}

async function lookupDemand(projectId: string, market: string, locale: string, due: { id: string; keyword: string | null }[], now: Date) {
  const db = await getDb();
  const withKw = due.filter((d) => d.keyword);
  if (dataForSeoConfigured() && withKw.length) {
    const keywords = [...new Set(withKw.map((d) => d.keyword!.slice(0, 80)))].slice(0, 1000);
    const r = await dfs<{ keyword: string; search_volume: number | null }>(
      "/v3/keywords_data/google_ads/search_volume/live",
      [{ keywords, location_name: market, language_code: (locale.split("-")[0] || "en").toLowerCase() }],
      90_000,
    );
    const vol = new Map((r.tasks?.[0]?.result ?? []).map((x) => [x.keyword.toLowerCase(), x.search_volume ?? 0]));
    for (const d of withKw) {
      const v = vol.get(d.keyword!.toLowerCase());
      await db.update(s.prompts).set({ demand: v ?? 0, demandSource: "dataforseo", demandAt: now }).where(eq(s.prompts.id, d.id));
    }
    return withKw.length;
  }
  const impr = await db
    .select({ promptId: s.searchQueries.promptId, n: sql<number>`sum(${s.searchQueries.impressions})::int` })
    .from(s.searchQueries)
    .where(and(eq(s.searchQueries.projectId, projectId), isNotNull(s.searchQueries.promptId), inArray(s.searchQueries.promptId, due.map((d) => d.id))))
    .groupBy(s.searchQueries.promptId);
  for (const row of impr) if (row.promptId) await db.update(s.prompts).set({ demand: Number(row.n), demandSource: "search_console", demandAt: now }).where(eq(s.prompts.id, row.promptId));
  return impr.length;
}

export async function measureDueDemand() {
  const db = await getDb();
  const stale = new Date(Date.now() - STALE_DAYS * 86_400_000);
  const rows = await db
    .selectDistinct({ projectId: s.prompts.projectId })
    .from(s.prompts)
    .innerJoin(s.projects, eq(s.projects.id, s.prompts.projectId))
    .where(and(eq(s.prompts.scope, "category"), ne(s.prompts.status, "archived"), eq(s.projects.isDemo, false), or(isNull(s.prompts.demandAt), lt(s.prompts.demandAt, stale))))
    .limit(20);
  for (const r of rows) {
    try {
      await measureDemand(r.projectId);
    } catch (e) {
      console.warn(`[demand] ${r.projectId}:`, (e as Error).message);
      // No balance or a bad login fails for every project alike
      if (e instanceof VendorAccountError) break;
    }
  }
  return rows.length;
}
