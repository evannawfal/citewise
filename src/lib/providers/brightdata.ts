import { and, gte, like, ne, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { PlatformId } from "@/db/schema";
import { cleanMarkdown, placeCitations } from "./text";
import { PermanentProviderError, TaskFailedError, type ProviderAdapter, type ProviderResult } from "./types";

// Bright Data: reads the consumer apps (ChatGPT, Gemini, Copilot Search), AI
// Mode and Google's results page. The first 5,000 records a month are free,
// then each one costs the same. Failed records are not charged.

const API = "https://api.brightdata.com/datasets/v3";
const SERP = "https://ub.api.brightdata.com/request";
const USD = 0.0015;

// Every model id served here ends with this, which is how the cap counts them
export const BRIGHTDATA_SUFFIX = "-brightdata";

function headers() {
  const key = process.env.BRIGHTDATA_API_KEY;
  if (!key) throw new PermanentProviderError("BRIGHTDATA_API_KEY is not set");
  return { authorization: `Bearer ${key}`, "content-type": "application/json" };
}

async function call(url: string, body?: unknown, timeoutMs = 30_000): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: headers(),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) {
    const msg = `Bright Data HTTP ${res.status}: ${(res.headers.get("x-brd-error") ?? text).slice(0, 300)}`;
    // Bad key, no balance or a rejected input: trying again changes nothing
    const permanent = [400, 401, 402, 403, 404].includes(res.status) || /suspended/i.test(msg);
    throw permanent ? new PermanentProviderError(msg) : new Error(msg);
  }
  try {
    return { status: res.status, json: JSON.parse(text) };
  } catch {
    if (res.status === 202) return { status: 202, json: null };
    throw new Error(`Bright Data sent a response that is not JSON: ${text.slice(0, 200)}`);
  }
}

// Projects store the market as a name ("Canada", or "Vancouver,British
// Columbia,Canada"); Bright Data wants the country's two-letter code.
let codes: Map<string, string> | null = null;
export function countryCode(market: string): string {
  if (!codes) {
    codes = new Map([["usa", "US"], ["uk", "GB"], ["great britain", "GB"]]);
    const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    for (let a = 65; a <= 90; a++)
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        const name = names.of(code)?.toLowerCase();
        // Retired codes (DD, UK) share a current country's name; keep the one
        // that is its own canonical form
        if (name && new Intl.Locale(`und-${code}`).region === code && !codes.has(name)) codes.set(name, code);
      }
  }
  const country = market.split(",").pop()!.trim();
  const code = codes.get(country.toLowerCase()) ?? (/^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : null);
  // Without a country the answer would come from anywhere and look like this market
  if (!code) throw new PermanentProviderError(`Bright Data needs a country as the market, and "${market}" is not one`);
  return code;
}

const languageOf = (locale: string) => (locale.split("-")[0] || "en").toLowerCase();

type Cited = { url?: string; title?: string | null; cited?: boolean };
type AnswerRecord = {
  answer_text?: string | null;
  answer_text_markdown?: string | null;
  citations?: Cited[] | null;
  search_sources?: Cited[] | null;
  web_search_triggered?: boolean | null;
  web_search_query?: string[] | null;
  model?: string | null;
  error?: string;
  error_code?: string;
};

function parse(model: string, r: AnswerRecord): ProviderResult {
  const text = cleanMarkdown(r.answer_text_markdown || r.answer_text || "");
  if (!text) throw new TaskFailedError("Bright Data returned an empty answer");
  const seen = new Set<string>();
  // `cited: false` marks pages listed under "More" that the answer never used
  const sources = (r.citations ?? []).filter((c): c is Cited & { url: string } => !!c.url && c.cited !== false && !seen.has(c.url) && !!seen.add(c.url));
  return {
    text,
    citations: placeCitations(text, sources),
    searchPerformed: r.web_search_triggered ?? sources.length > 0,
    model: r.model ? `${model}:${r.model}` : model,
    costUsd: USD,
    // The records also carry the page's HTML several times over
    raw: { answer_text: r.answer_text, citations: r.citations, search_sources: r.search_sources, web_search_query: r.web_search_query, model: r.model },
  };
}

function scraper(a: { id: PlatformId; model: string; dataset: string; input: (prompt: string, o: { locale: string; market: string }) => Record<string, unknown> }): ProviderAdapter & Required<Pick<ProviderAdapter, "submit" | "poll">> {
  return {
    id: a.id,
    defaultModel: () => a.model,
    async collect() {
      throw new PermanentProviderError("Bright Data answers are collected through its queue");
    },
    async submit(prompt, opts) {
      const { json } = await call(`${API}/trigger?dataset_id=${a.dataset}&include_errors=true`, { input: [{ prompt: prompt.slice(0, 4000), ...a.input(prompt, opts) }] });
      const taskId = (json as { snapshot_id?: string } | null)?.snapshot_id;
      if (!taskId) throw new Error("Bright Data did not return a snapshot id");
      return { taskId, costUsd: null };
    },
    async poll(taskId) {
      const id = encodeURIComponent(taskId);
      const p = (await call(`${API}/progress/${id}`)).json as { status?: string; error_message?: string } | null;
      if (p?.status === "failed" || p?.status === "canceled") {
        const msg = `Bright Data job ${p.status}: ${p.error_message ?? "no details"}`;
        throw /suspended|activate|validation/i.test(msg) ? new PermanentProviderError(msg) : new TaskFailedError(msg);
      }
      if (p?.status !== "ready") return null;
      const { status, json } = await call(`${API}/snapshot/${id}?format=json`);
      if (status === 202) return null;
      const r = (Array.isArray(json) ? json[0] : json) as AnswerRecord | undefined;
      if (!r) throw new TaskFailedError("Bright Data returned no record");
      if (r.error || r.error_code) throw new TaskFailedError(`Bright Data could not read the answer: ${r.error_code ?? ""} ${r.error ?? ""}`.trim().slice(0, 300));
      return parse(a.model, r);
    },
    pollDelayMs: (opts) => (opts.urgent ? 20_000 : 90_000),
    maxWaitMs: () => 45 * 60_000,
  };
}

export const brightDataChatGptAdapter = scraper({
  id: "chatgpt",
  model: "chatgpt-app-brightdata",
  dataset: "gd_m7aof0k82r803d5bjm",
  input: (_, o) => ({ url: "https://chatgpt.com/", country: countryCode(o.market), web_search: true }),
});

// Bright Data cannot read Gemini from European countries and rejects them
export const brightDataGeminiAdapter = scraper({
  id: "gemini",
  model: "gemini-app-brightdata",
  dataset: "gd_mbz66arm2mf9cu856y",
  input: (_, o) => ({ url: "https://gemini.google.com/", country: countryCode(o.market) }),
});

export const brightDataAiModeAdapter = scraper({
  id: "google_ai_mode",
  model: "google-ai-mode-brightdata",
  dataset: "gd_mcswdt6z2elth3zqr2",
  input: (prompt, o) => ({ url: `https://www.google.com/search?${new URLSearchParams({ udm: "50", q: prompt.slice(0, 1500) })}`, country: countryCode(o.market), hl: languageOf(o.locale) }),
});

// This scraper takes no country, so answers are not tied to the project's market
export const brightDataCopilotAdapter = scraper({
  id: "copilot",
  model: "copilot-search-brightdata",
  dataset: "gd_mwccaeuk8oyhtzmkf",
  input: () => ({ url: "https://www.bing.com/copilotsearch" }),
});

// ---------------------------------------------------------------------------
// Google AI Overviews via the SERP API, which answers in one call
// ---------------------------------------------------------------------------
type Block = { type?: string; title?: string; snippet?: string; list?: Block[] };
type Overview = { texts?: Block[] | null; references?: { href?: string; title?: string }[] | null };

function blockText(b: Block): string {
  const items = (b.list ?? []).map(blockText).filter(Boolean).map((t) => `- ${t}`);
  return [b.title, b.snippet, items.join("\n")]
    .filter(Boolean)
    .join("\n")
    // Text Google adds for screen readers on every link
    .replace(/\s*\.?\s*Opens in new tab\.?\s*/g, " ")
    .trim();
}

export const brightDataAiOverviewAdapter: ProviderAdapter = {
  id: "google_ai_overview",
  defaultModel: () => "google-ai-overview-brightdata",
  async collect(prompt, opts) {
    const zone = process.env.BRIGHTDATA_SERP_ZONE;
    if (!zone) throw new PermanentProviderError("BRIGHTDATA_SERP_ZONE is not set");
    const q = new URLSearchParams({ q: prompt.slice(0, 700), gl: countryCode(opts.market).toLowerCase(), hl: languageOf(opts.locale), brd_ai_overview: "2", brd_json: "1" });
    const { json } = await call(SERP, { zone, url: `https://www.google.com/search?${q}`, format: "raw" }, 120_000);
    const page = json as { general?: unknown; organic?: unknown; ai_overview?: Overview | null } | null;
    // A page that was not a results page must not count as "no overview shown"
    if (!page?.general && !page?.organic && !page?.ai_overview) throw new Error("Bright Data returned no Google results page");
    const o = page.ai_overview;
    const text = (o?.texts ?? []).map(blockText).filter(Boolean).join("\n\n");
    const seen = new Set<string>();
    const refs = (o?.references ?? []).flatMap((r) => (r.href && !seen.has(r.href) && seen.add(r.href) ? [{ url: r.href, title: r.title }] : []));
    return {
      text,
      citations: placeCitations(text, refs),
      searchPerformed: !!text,
      model: "google-ai-overview-brightdata",
      costUsd: USD,
      raw: { ai_overview: o ?? null },
    };
  },
};

// ---------------------------------------------------------------------------
// Monthly cap
// ---------------------------------------------------------------------------
// Bright Data does not stop at the end of the free credits: the balance goes
// negative and the account is suspended. Stop a little short of 5,000 unless
// the server says otherwise. Set 0 for no cap.
export async function assertBrightDataAllowance(answerId: string) {
  const cap = Number(process.env.BRIGHTDATA_MONTHLY_LIMIT ?? 4900);
  if (!cap) return;
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const db = await getDb();
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.answers)
    .where(and(gte(s.answers.createdAt, month), like(s.answers.model, `%${BRIGHTDATA_SUFFIX}%`), ne(s.answers.id, answerId)));
  if (Number(n) >= cap) throw new PermanentProviderError(`The monthly Bright Data limit of ${cap} answers is used up. It resets on the 1st; BRIGHTDATA_MONTHLY_LIMIT raises it.`);
}
