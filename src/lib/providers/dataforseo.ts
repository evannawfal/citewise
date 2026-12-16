import type { ProviderAdapter, ProviderResult, CollectOptions } from "./types";
import { cleanMarkdown, placeCitations } from "./text";
import { PermanentProviderError, VendorAccountError } from "./types";
import type { PlatformId } from "@/db/schema";

// DataForSEO: a licensed data vendor that collects answers from the consumer
// apps (ChatGPT, Gemini) and from Google's AI surfaces. One login covers all.

const BASE = process.env.DATAFORSEO_BASE_URL ?? "https://api.dataforseo.com";

export const dataForSeoConfigured = () => !!(process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD);

function auth() {
  const login = process.env.DATAFORSEO_LOGIN;
  const pass = process.env.DATAFORSEO_PASSWORD;
  if (!login || !pass) throw new VendorAccountError("DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD are not set");
  return "Basic " + Buffer.from(`${login}:${pass}`).toString("base64");
}

// Task codes that mean "not finished yet" rather than "failed"
const PENDING = new Set([40601, 40602, 20100]);

// Codes about the account: login, verification, balance, spending limit,
// subscription and IP rules (docs.dataforseo.com/v3/appendix/errors)
const ACCOUNT = new Set([40100, 40104, 40200, 40201, 40203, 40204, 40207, 40208, 40210]);
const NO_RESULTS = 40102;

// The same codes arrive on the whole response or on the task inside it
function codeError(code: number, message: string): Error {
  if (ACCOUNT.has(code)) return new VendorAccountError(message);
  return code === NO_RESULTS ? new PermanentProviderError(message) : new Error(message);
}

type DfsTask<R> = { id: string; status_code: number; status_message: string; cost?: number; result: R[] | null };
type DfsEnvelope<R> = { status_code: number; status_message: string; cost?: number; tasks?: DfsTask<R>[] };

export async function dfs<R>(path: string, body?: unknown, timeoutMs = 130_000): Promise<DfsEnvelope<R>> {
  const res = await fetch(BASE + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: auth(), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let env: DfsEnvelope<R> | null = null;
  try {
    env = JSON.parse(text) as DfsEnvelope<R>;
  } catch {}
  // The envelope's own code says more than the HTTP status, when there is one
  if (!env?.status_code) {
    if (res.status === 401 || res.status === 403) throw new VendorAccountError(`DataForSEO rejected the credentials (HTTP ${res.status})`);
    if (res.status === 402) throw new VendorAccountError("DataForSEO account has no balance left");
    throw new Error(`DataForSEO HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  // 40xxx at the envelope level means the request itself is wrong, unpaid,
  // or (on a task_get) not finished
  if (env.status_code >= 40000) {
    if (PENDING.has(env.status_code)) return { ...env, tasks: [{ id: "", status_code: env.status_code, status_message: env.status_message, result: null }] };
    throw codeError(env.status_code, `DataForSEO ${env.status_code}: ${env.status_message}`);
  }
  return env;
}

// Why the account cannot pay for a scan costing `usd`, or null. Reading the
// account is free. A check that cannot be made never blocks a scan.
export async function dataForSeoProblem(usd: number): Promise<string | null> {
  let balance: number | undefined;
  try {
    const env = await dfs<{ money?: { balance?: number } }>("/v3/appendix/user_data", undefined, 10_000);
    balance = env.tasks?.[0]?.result?.[0]?.money?.balance;
  } catch (e) {
    if (e instanceof VendorAccountError) return e.message;
    console.warn("[preflight] DataForSEO:", (e as Error).message.replace(/[\r\n]/g, " "));
  }
  if (balance === undefined || (balance > 0 && balance >= usd)) return null;
  return `the DataForSEO balance is US$${balance.toFixed(2)} and this scan needs about US$${usd.toFixed(2)}. Add funds, or pick another source for these engines in Settings`;
}

const languageOf = (locale: string) => (locale.split("-")[0] || "en").toLowerCase();

// DataForSEO decodes %## and "+" in keywords, so "50% off" or "C++" would
// reach the engine as different words unless they are escaped.
const keywordOf = (prompt: string, max: number) => prompt.slice(0, max).replace(/%/g, "%25").replace(/\+/g, "%2B");

// Named for ChatGPT, the first engine to use the queue; it covers them all.
const dataForSeoQueueEnabled = () => process.env.DATAFORSEO_CHATGPT_METHOD !== "live";

type Task = Record<string, unknown>;

// Queue methods: standard (up to 45 min, cheapest) for scheduled scans,
// priority (minutes, twice the price) when someone started the scan by hand.
// The live method answers in one call and costs over three times the standard.
function dfsAdapter<R>(a: { id: PlatformId; model: string; path: string; task: (prompt: string, opts: CollectOptions) => Task; parse: (r: R, cost: number | null, raw: { task_id: string; result: R }) => ProviderResult }): ProviderAdapter {
  return {
    id: a.id,
    defaultModel: () => a.model,
    async collect(prompt, opts) {
      const env = await dfs<R>(`${a.path}/live/advanced`, [a.task(prompt, opts)]);
      const t = env.tasks?.[0];
      if (!t) throw new Error("DataForSEO returned no task");
      if (t.status_code >= 40000) throw codeError(t.status_code, `DataForSEO task ${t.status_code}: ${t.status_message}`);
      const r = t.result?.[0];
      if (!r) throw new Error("DataForSEO returned no result");
      return a.parse(r, t.cost ?? env.cost ?? null, { task_id: t.id, result: r });
    },
    async submit(prompt, opts) {
      const env = await dfs<unknown>(`${a.path}/task_post`, [{ ...a.task(prompt, opts), priority: opts.urgent ? 2 : 1 }], 30_000);
      const t = env.tasks?.[0];
      if (!t || t.status_code >= 40000) throw codeError(t?.status_code ?? 0, `DataForSEO could not queue the task: ${t?.status_code} ${t?.status_message ?? env.status_message}`);
      return { taskId: t.id, costUsd: t.cost ?? null };
    },
    async poll(taskId) {
      const env = await dfs<R>(`${a.path}/task_get/advanced/${encodeURIComponent(taskId)}`, undefined, 30_000);
      const t = env.tasks?.[0];
      if (!t) return null;
      if (PENDING.has(t.status_code)) return null;
      if (t.status_code >= 40000) throw codeError(t.status_code, `DataForSEO task ${t.status_code}: ${t.status_message}`);
      const r = t.result?.[0];
      if (!r) return null;
      return a.parse(r, null, { task_id: t.id, result: r });
    },
    queueEnabled: dataForSeoQueueEnabled,
    pollDelayMs: (opts) => (opts.urgent ? 20_000 : 90_000),
    maxWaitMs: (opts) => (opts.urgent ? 20 * 60_000 : 90 * 60_000),
  };
}

// ---------------------------------------------------------------------------
// ChatGPT and Gemini (the consumer apps) via the LLM Scraper
// ---------------------------------------------------------------------------
type AppResult = {
  model?: string;
  markdown?: string;
  datetime?: string;
  check_url?: string;
  sources?: { url?: string; title?: string; domain?: string; snippet?: string }[] | null;
  search_results?: { url?: string; title?: string }[] | null;
  fan_out_queries?: string[] | null;
};

function appResult(app: "chatgpt-app" | "gemini-app", r: AppResult, cost: number | null, raw: unknown): ProviderResult {
  const text = cleanMarkdown(r.markdown ?? "");
  const seen = new Set<string>();
  const sources = (r.sources ?? []).filter((s): s is { url: string; title?: string } => !!s.url && !seen.has(s.url) && !!seen.add(s.url));
  return {
    text,
    citations: placeCitations(text, sources),
    searchPerformed: (r.search_results?.length ?? 0) > 0 || (r.fan_out_queries?.length ?? 0) > 0 || sources.length > 0,
    model: r.model ? `${app}:${r.model}` : app,
    costUsd: cost,
    raw,
  };
}

const forceSearch = () => process.env.DATAFORSEO_FORCE_WEB_SEARCH !== "0";

const appTask = (prompt: string, opts: CollectOptions): Task => ({
  keyword: keywordOf(prompt, 2000),
  location_name: opts.market,
  language_code: languageOf(opts.locale),
});

export const dataForSeoChatGptAdapter = dfsAdapter<AppResult>({
  id: "chatgpt",
  model: "chatgpt-app",
  path: "/v3/ai_optimization/chat_gpt/llm_scraper",
  task: (prompt, opts) => ({ ...appTask(prompt, opts), force_web_search: forceSearch() }),
  parse: (r, cost, raw) => appResult("chatgpt-app", r, cost, raw),
});

// Gemini has no way to force a search, so some answers come without sources.
export const dataForSeoGeminiAdapter = dfsAdapter<AppResult>({
  id: "gemini",
  model: "gemini-app",
  path: "/v3/ai_optimization/gemini/llm_scraper",
  task: appTask,
  parse: (r, cost, raw) => appResult("gemini-app", r, cost, raw),
});

// ---------------------------------------------------------------------------
// Google AI Overviews and AI Mode via the SERP API
// ---------------------------------------------------------------------------
type DfsItem = { type?: string; text?: string; markdown?: string; items?: DfsItem[]; references?: { url?: string; title?: string; domain?: string }[] | null; asynchronous_ai_overview?: boolean };

// The answer block's own markdown already holds the full text; its children
// repeat it in pieces. References can sit at any level.
function collectRefs(items: DfsItem[], out: { url: string; title?: string }[]) {
  for (const it of items) {
    for (const r of it.references ?? []) if (r.url) out.push({ url: r.url, title: r.title });
    if (it.items) collectRefs(it.items, out);
  }
}

function textOf(block: DfsItem): string {
  if (block.markdown) return block.markdown;
  return (block.items ?? []).map((c) => c.markdown ?? c.text ?? "").filter(Boolean).join("\n\n");
}

const isAnswerBlock = (t?: string) => !!t && /ai_overview/.test(t) && !t.startsWith("ai_overview_");

type SerpResult = { items?: DfsItem[] | null; check_url?: string };

function googleAi(id: "google_ai_overview" | "google_ai_mode"): ProviderAdapter {
  const model = id === "google_ai_mode" ? "google-ai-mode" : "google-ai-overview";
  return dfsAdapter<SerpResult>({
    id,
    model,
    path: id === "google_ai_mode" ? "/v3/serp/google/ai_mode" : "/v3/serp/google/organic",
    task: (prompt, opts) => ({
      keyword: keywordOf(prompt, 700),
      location_name: opts.market,
      language_code: languageOf(opts.locale),
      device: "desktop",
      // Repairing the organic results costs an extra page per call and is on
      // by default from 21 December 2026; only the AI answer is read here
      ...(id === "google_ai_overview" ? { load_async_ai_overview: true, resolve_poisoned_results: false } : {}),
    }),
    parse: (r, cost) => {
      const blocks = (r.items ?? []).filter((i) => isAnswerBlock(i.type));
      const refs: { url: string; title?: string }[] = [];
      collectRefs(blocks, refs);
      const seen = new Set<string>();
      const unique = refs.filter((x) => (seen.has(x.url) ? false : (seen.add(x.url), true)));
      const text = blocks.map(textOf).filter(Boolean).join("\n\n");
      return {
        text,
        citations: placeCitations(text, unique),
        // An empty result means Google showed no AI answer for this query
        searchPerformed: blocks.length > 0,
        model,
        costUsd: cost,
        raw: { blocks, check_url: r.check_url },
      };
    },
  });
}

export const aiOverviewAdapter = googleAi("google_ai_overview");
export const aiModeAdapter = googleAi("google_ai_mode");
