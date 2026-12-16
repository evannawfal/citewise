import { and, gte, like, ne, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { PlatformId } from "@/db/schema";
import { cleanMarkdown, placeCitations } from "./text";
import { PermanentProviderError, RetryLaterError, TaskFailedError, VendorAccountError, type ProviderAdapter, type ProviderResult } from "./types";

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
  if (!key) throw new VendorAccountError("BRIGHTDATA_API_KEY is not set");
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
  // The reason is in the headers, under one of two names, and can come with
  // status 200 and an empty page
  const reason = res.headers.get("x-brd-error") ?? res.headers.get("x-brd-err-msg") ?? res.headers.get("x-brd-error-code") ?? res.headers.get("x-brd-err-code");
  if (!res.ok) {
    const msg = `Bright Data HTTP ${res.status}: ${(reason ?? text).slice(0, 300)}`;
    if ([401, 402, 403].includes(res.status) || /suspended/i.test(msg)) throw new VendorAccountError(msg);
    // A rejected input: trying again changes nothing
    throw [400, 404].includes(res.status) ? new PermanentProviderError(msg) : new Error(msg);
  }
  try {
    return { status: res.status, json: JSON.parse(text) };
  } catch {
    if (res.status === 202) return { status: 202, json: null };
    if (reason && /suspended/i.test(reason)) throw new VendorAccountError(`Bright Data: ${reason.slice(0, 300)}`);
    if (reason || !text.trim()) throw new Error(`Bright Data could not read the page: ${reason?.slice(0, 300) ?? "it sent an empty reply"}`);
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

// Google's pages link out through redirects ("/goto?url=..."). Returns the
// page behind one, or null when Google does not say.
const REDIRECT = /^https:\/\/www\.google\.[a-z.]+\/(goto|url)\?/;
async function behindRedirect(href: string): Promise<string | null> {
  // Google only redirects GET, not HEAD
  for (let i = 0; i < 2; i++)
    try {
      const res = await fetch(href, { redirect: "manual", signal: AbortSignal.timeout(8000) });
      const to = res.headers.get("location");
      // An unread body holds its connection, and the other links wait for it
      await res.body?.cancel();
      if (to && /^https?:/.test(to) && !/^https?:\/\/([a-z]+\.)?google\.[a-z.]+\/(sorry|goto|url)/.test(to)) return to;
    } catch {}
  return null;
}

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "");
const isHomepage = (url: string) => URL.canParse(url) && new URL(url).pathname === "/" && !new URL(url).search;

// AI Mode's records often cut a source down to its homepage. The full link is
// in the page, behind a redirect; source cards come last, so the last link to
// a site is the one to keep.
async function fullLinks(html: string): Promise<Map<string, string>> {
  const hrefs = [...new Set([...html.matchAll(/<a [^>]*href="((?:https:\/\/www\.google\.com)?\/goto\?url=[^"]+)"/g)].map((m) => new URL(m[1].replace(/&amp;/g, "&"), "https://www.google.com").href))].slice(-40);
  const pages = await Promise.all(hrefs.map(behindRedirect));
  return new Map(pages.flatMap((u) => (u ? [[hostOf(u), u] as const] : [])));
}

type Cited = { url?: string; title?: string | null; cited?: boolean };
type AnswerRecord = {
  answer_text?: string | null;
  answer_text_markdown?: string | null;
  answer_html?: string | null;
  citations?: Cited[] | null;
  search_sources?: Cited[] | null;
  web_search_triggered?: boolean | null;
  web_search_query?: string[] | null;
  model?: string | null;
  error?: string;
  error_code?: string;
};

// Gemini links to the sentence it used (#:~:text=...), which would make one
// page look like several
const pageUrl = (url: string) => url.replace(/#?:~:text=.*$/, "");

// Copilot marks sources with links that have no words: "[](https://...)".
// Take them out of the text and remember where they stood.
function liftEmptyLinks(md: string): { text: string; ends: Map<string, number> } {
  const ends = new Map<string, number>();
  let text = "";
  let from = 0;
  for (const m of md.matchAll(/[ \t]*\[\]\(([^)\s]+)\)/g)) {
    text += md.slice(from, m.index);
    from = m.index + m[0].length;
    const url = pageUrl(m[1]);
    if (!ends.has(url)) ends.set(url, text.length);
  }
  return { text: text + md.slice(from), ends };
}

// Screen-reader markers, and links that only lead to a Google redirect
const withoutGoogleMarks = (md: string) => md.replace(/\[Highlight (?:start|end)\][ \t]*/g, "").replace(/\[([^\]]*)\]\((?:https:\/\/www\.google\.com)?\/goto\?[^)]*\)/g, "$1");

async function parse(model: string, r: AnswerRecord): Promise<ProviderResult> {
  const { text, ends } = liftEmptyLinks(withoutGoogleMarks(cleanMarkdown(r.answer_text_markdown || r.answer_text || "")).trim());
  if (!text) throw new TaskFailedError("Bright Data returned an empty answer");
  const seen = new Set<string>();
  // `cited: false` marks pages listed under "More" that the answer never used
  const cited = (r.citations ?? []).filter((c) => c.url && c.cited !== false);
  const full = model.startsWith("google-ai-mode") && cited.some((c) => isHomepage(c.url!)) ? await fullLinks(r.answer_html ?? "") : null;
  const pages = await Promise.all(
    cited.map(async (c) => {
      const url = REDIRECT.test(c.url!) ? await behindRedirect(c.url!) : isHomepage(c.url!) ? (full?.get(hostOf(c.url!)) ?? c.url!) : c.url!;
      return { url: url && pageUrl(url), title: c.title };
    }),
  );
  const sources = pages.flatMap((c) => {
    const { url } = c;
    return url && !seen.has(url) && seen.add(url) ? [{ url, title: c.title }] : [];
  });
  return {
    text,
    citations: placeCitations(text, sources).map((c) => (c.end == null && ends.has(c.url) ? { ...c, start: null, end: ends.get(c.url) } : c)),
    // The flag is sometimes false on an answer that cites pages
    searchPerformed: r.web_search_triggered || sources.length > 0,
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
        if (/suspended|activate/i.test(msg)) throw new VendorAccountError(msg);
        throw /validation/i.test(msg) ? new PermanentProviderError(msg) : new TaskFailedError(msg);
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
    // Most finish in one to five minutes; a few never do
    maxWaitMs: (opts) => (opts.urgent ? 12 : 30) * 60_000,
    replaceStale: true,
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
type Block = { type?: string; title?: string; snippet?: string; list?: Block[]; links?: { text?: string; link?: string }[] };
type Overview = { texts?: Block[] | null; references?: { href?: string; title?: string; domain?: string }[] | null };

// A snippet ends with the label of its source button ("NerdWallet +2"), which
// would otherwise be counted as the answer naming that brand.
function withoutSourceLabel(b: Block): string {
  const t = (b.snippet ?? "").replace(/\s*\[Highlight (?:start|end)\]\s*/g, " ").replace(/ ([,.;:!?])/g, "$1");
  if (t.includes("\u2060")) return t.slice(0, t.indexOf("\u2060"));
  return b.links?.some((l) => !l.text) ? t.replace(/([.!?)])\s+[^.!?]{1,40}$/, "$1") : t;
}

function blockText(b: Block): string {
  const items = (b.list ?? []).map(blockText).filter(Boolean).map((t) => `- ${t}`);
  return [b.title, withoutSourceLabel(b), items.join("\n")]
    .filter(Boolean)
    .join("\n")
    // Text Google adds for screen readers on every link
    .replace(/\s*\.?\s*Opens in new tab\.?\s*/g, " ")
    .trim();
}

// A question that failed is refused for 15 seconds, so a quick retry only
// fails again
async function searchPage(body: unknown): Promise<unknown> {
  try {
    const { json } = await call(SERP, body, 110_000);
    const page = json as { general?: unknown; organic?: unknown; ai_overview?: unknown } | null;
    // A page that was not a results page must not count as "no overview shown"
    if (!page?.general && !page?.organic && !page?.ai_overview) throw new Error("Bright Data returned no Google results page");
    return page;
  } catch (e) {
    throw e instanceof PermanentProviderError ? e : new RetryLaterError((e as Error).message);
  }
}

export const brightDataAiOverviewAdapter: ProviderAdapter = {
  id: "google_ai_overview",
  defaultModel: () => "google-ai-overview-brightdata",
  async collect(prompt, opts) {
    const zone = process.env.BRIGHTDATA_SERP_ZONE;
    if (!zone) throw new VendorAccountError("BRIGHTDATA_SERP_ZONE is not set");
    const q = new URLSearchParams({ q: prompt.slice(0, 700), gl: countryCode(opts.market).toLowerCase(), hl: languageOf(opts.locale), brd_ai_overview: "2", brd_json: "1" });
    const page = (await searchPage({ zone, url: `https://www.google.com/search?${q}`, format: "raw" })) as { ai_overview?: Overview | null };
    const o = page.ai_overview;
    const text = (o?.texts ?? []).map(blockText).filter(Boolean).join("\n\n");
    const seen = new Set<string>();
    const found = await Promise.all(
      // When the redirect cannot be read, the site itself is still right
      (o?.references ?? []).map(async (r) => ({ url: r.href && REDIRECT.test(r.href) ? ((await behindRedirect(r.href)) ?? r.domain) : (r.href ?? r.domain), title: r.title })),
    );
    const refs = found.flatMap((r) => (r.url && !seen.has(r.url) && seen.add(r.url) ? [{ url: r.url, title: r.title }] : []));
    return {
      text,
      citations: placeCitations(text, refs),
      searchPerformed: !!text,
      model: "google-ai-overview-brightdata",
      costUsd: USD,
      // Without the inline pictures, which are most of its size
      raw: { ai_overview: JSON.parse(JSON.stringify(o ?? null, (k, v) => (/^(image|icon)/.test(k) ? undefined : v))) },
    };
  },
};

// ---------------------------------------------------------------------------
// Monthly cap
// ---------------------------------------------------------------------------
// Bright Data does not stop at the end of the free credits: the balance goes
// negative and the account is suspended. Stop a little short of 5,000 unless
// the server says otherwise. Set 0 for no cap.
const monthlyCap = () => Number(process.env.BRIGHTDATA_MONTHLY_LIMIT ?? 4900);

async function usedThisMonth(exceptAnswerId = "") {
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const db = await getDb();
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.answers)
    .where(and(gte(s.answers.createdAt, month), like(s.answers.model, `%${BRIGHTDATA_SUFFIX}%`), ne(s.answers.id, exceptAnswerId)));
  return Number(n);
}

export async function assertBrightDataAllowance(answerId: string) {
  const cap = monthlyCap();
  if (cap && (await usedThisMonth(answerId)) >= cap) throw new VendorAccountError(`The monthly Bright Data limit of ${cap} answers is used up. It resets on the 1st; BRIGHTDATA_MONTHLY_LIMIT raises it.`);
}

// Account pages are free to read, but a key made for collecting answers may
// not be allowed to (403). That says nothing about whether it can collect.
async function accountPage<T>(path: string): Promise<T | null> {
  const res = await fetch(`https://api.brightdata.com/${path}`, { headers: headers(), signal: AbortSignal.timeout(10_000) });
  if (res.status === 401) throw new VendorAccountError("Bright Data rejected the API key (HTTP 401)");
  return res.ok ? ((await res.json()) as T) : null;
}

// Why the account cannot supply this many answers, or null. A check that
// cannot be made never blocks a scan.
export async function brightDataProblem(answers: number): Promise<string | null> {
  const cap = monthlyCap();
  if (cap) {
    const left = Math.max(0, cap - (await usedThisMonth()));
    if (left < answers) return `${left} of the ${cap} Bright Data answers allowed this month are left and this scan needs ${answers}. The count resets on the 1st; BRIGHTDATA_MONTHLY_LIMIT raises it`;
  }
  try {
    const [tier, funds] = await Promise.all([
      accountPage<{ is_enabled?: boolean; left_credits?: number }>("trials/free_tier"),
      accountPage<{ balance?: number; credit?: number; prepayment?: number }>("customer/balance"),
    ]);
    if (typeof tier?.left_credits !== "number" || typeof funds?.balance !== "number" || funds.prepayment) return null;
    const paid = answers - (tier.is_enabled ? tier.left_credits : 0);
    const money = funds.balance + (funds.credit ?? 0);
    if (paid > 0 && money < paid * USD) return `Bright Data has ${tier.left_credits} free answers and US$${money.toFixed(2)} left, and this scan needs ${answers} answers. Add funds at Bright Data`;
  } catch (e) {
    if (e instanceof VendorAccountError) return e.message;
    console.warn("[preflight] Bright Data:", (e as Error).message.replace(/[\r\n]/g, " "));
  }
  return null;
}
