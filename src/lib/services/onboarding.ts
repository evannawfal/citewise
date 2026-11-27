import { z } from "zod";
import { llmAvailable, llmJson } from "@/lib/llm";
import { fetchPage } from "@/lib/research/fetchpage";
import { cleanDomain } from "@/lib/analyzer/urls";
import { writeCategoryPrompts } from "./category";

const SetupLlm = z.object({
  brandName: z.string(),
  description: z.string(),
  audience: z.string(),
  category: z.string().describe("2 to 5 words: the generic product category a buyer would search for, e.g. 'invoicing software'. No differentiators."),
  aliases: z.array(z.string()).describe("Other names and spellings of the company itself (former names, abbreviations). Never generic words."),
  products: z.array(z.string()).describe("Separately named products or apps, written as the site names them (e.g. 'FreshBooks Payments'). Not feature names like 'Invoicing'."),
  competitors: z.array(z.object({ name: z.string(), domain: z.string() })),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  topics: z.array(z.string()),
  prompts: z.array(
    z.object({
      text: z.string(),
      topic: z.string(),
      persona: z.enum(["discoverer", "buyer", "evaluator"]),
      intent: z.enum(["comparison", "alternatives", "use_case", "purchase", "awareness"]),
    }),
  ),
});

type Llm = z.infer<typeof SetupLlm>;
export type SetupPrompt = Llm["prompts"][number] & { scope: "niche" | "category"; keyword: string | null };
export type SetupSuggestionT = Omit<Llm, "prompts"> & { prompts: SetupPrompt[] };

// Share of suggested questions written from the category alone
const CATEGORY_SHARE = 0.3;

// Read the company's site once and propose a starting setup (F04). Every
// suggestion is editable before anything is tracked. Niche questions come
// from the site; category questions are then written from the category name
// alone, so the first scan also shows who AIs name for the category at large.
export async function suggestSetup(input: { domain: string; description?: string; market: string; count?: number }): Promise<{ suggestion: SetupSuggestionT; siteRead: boolean; note: string | null }> {
  const domain = cleanDomain(input.domain);
  let site = "";
  let siteRead = false;
  let note: string | null = null;
  try {
    const p = await fetchPage(`https://${domain}/`);
    if ("blocked" in p) note = `Could not read the homepage: ${p.reason}`;
    else {
      site = `Title: ${p.title}\nDescription: ${p.description ?? ""}\nHeadings: ${p.headings.slice(0, 30).join(" | ")}\nText: ${p.text.slice(0, 6000)}`;
      siteRead = true;
    }
  } catch (e) {
    note = `Could not read the homepage: ${(e as Error).message}`;
  }
  const fallbackName = domain.split(".")[0].replace(/^\w/, (c) => c.toUpperCase());
  if (!llmAvailable()) {
    return {
      siteRead,
      note: "No analysis model is configured, so prompts were not suggested. Add them by hand or set OPENAI_API_KEY.",
      suggestion: { brandName: fallbackName, description: input.description ?? "", audience: "", category: "", aliases: [], products: [], competitors: [], facts: [], topics: [], prompts: [] },
    };
  }
  const count = input.count ?? 50;
  const categoryCount = Math.round(count * CATEGORY_SHARE);
  const nicheCount = count - categoryCount;
  const out = await llmJson({
    name: "setup_suggestion",
    system:
      "You set up AI-search visibility tracking for a company. Propose the buyer questions its customers would type into ChatGPT or Gemini when looking for this kind of product, " +
      "written the way a buyer types them, WITHOUT naming the company or any competitor. Group them into 5-10 topics that reflect distinct buying situations. " +
      "Mix personas: discoverer (exploring the problem), buyer (ready to choose), evaluator (comparing in detail). Competitors must be real companies that sell to the same buyers, with their main domain. " +
      "Facts are only things the website states explicitly (prices, plans, integrations, availability); leave them out if unsure.",
    user: `Domain: ${domain}\nMarket: ${input.market}\nCompany description from the user: ${input.description || "(none)"}\nNumber of prompts: ${nicheCount}\n\nHomepage:\n${site || "(could not be read)"}`,
    schema: SetupLlm,
    maxOutputTokens: 16000,
  });
  const niche: SetupPrompt[] = out.prompts.slice(0, nicheCount).map((p) => ({ ...p, scope: "niche", keyword: null }));
  let category: SetupPrompt[] = [];
  if (out.category.trim() && categoryCount) {
    try {
      const names = [out.brandName, ...out.aliases, ...out.competitors.map((c) => c.name)].map((n) => n.toLowerCase()).filter((n) => n.length > 2);
      category = (await writeCategoryPrompts({ category: out.category, market: input.market, audience: out.audience, count: categoryCount, existing: niche.map((p) => p.text) }))
        .filter((p) => !names.some((n) => p.text.toLowerCase().includes(n)))
        .map((p) => ({ ...p, scope: "category" as const }));
    } catch (e) {
      note = [note, `Category questions were not written: ${(e as Error).message}`].filter(Boolean).join(" ");
    }
  }
  return { suggestion: { ...out, prompts: [...niche, ...category] }, siteRead, note };
}
