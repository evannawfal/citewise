import type { ProviderAdapter, ProviderCitation, ProviderResult, CollectOptions } from "./types";
import { PermanentProviderError } from "./types";

// DataForSEO: a licensed data vendor that collects answers from the consumer
// apps (ChatGPT) and from Google's AI surfaces. One login covers all three.

const BASE = process.env.DATAFORSEO_BASE_URL ?? "https://api.dataforseo.com";

export const dataForSeoConfigured = () => !!(process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD);

function auth() {
  const login = process.env.DATAFORSEO_LOGIN;
  const pass = process.env.DATAFORSEO_PASSWORD;
  if (!login || !pass) throw new PermanentProviderError("DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD are not set");
  return "Basic " + Buffer.from(`${login}:${pass}`).toString("base64");
}

// Task codes that mean "not finished yet" rather than "failed"
const PENDING = new Set([40601, 40602, 20100]);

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
    if (res.status === 401 || res.status === 403) throw new PermanentProviderError(`DataForSEO rejected the credentials (HTTP ${res.status})`);
    if (res.status === 402) throw new PermanentProviderError("DataForSEO account has no balance left");
    throw new Error(`DataForSEO HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  // 40xxx at the envelope level means the request itself is wrong, unpaid,
  // or (on a task_get) not finished
  if (env.status_code >= 40000) {
    if (PENDING.has(env.status_code)) return { ...env, tasks: [{ id: "", status_code: env.status_code, status_message: env.status_message, result: null }] };
    const permanent = [40100, 40101, 40102, 40103, 40104, 40200, 40201, 40202, 40210].includes(env.status_code);
    const msg = `DataForSEO ${env.status_code}: ${env.status_message}`;
    throw permanent ? new PermanentProviderError(msg) : new Error(msg);
  }
  return env;
}

const languageOf = (locale: string) => (locale.split("-")[0] || "en").toLowerCase();

// ---------------------------------------------------------------------------
// ChatGPT (the consumer app) via the LLM Scraper
// ---------------------------------------------------------------------------
type ChatGptResult = {
  model?: string;
  markdown?: string;
  datetime?: string;
  check_url?: string;
  sources?: { url?: string; title?: string; domain?: string; snippet?: string }[] | null;
  search_results?: { url?: string; title?: string }[] | null;
  fan_out_queries?: string[] | null;
};

// Place each citation's number where the answer links to it, when it does.
function placeCitations(text: string, sources: { url: string; title?: string | null }[]): ProviderCitation[] {
  return sources.map((s) => {
    const i = text.indexOf(s.url);
    if (i < 0) return { url: s.url, title: s.title ?? null };
    const close = text.indexOf(")", i);
    return { url: s.url, title: s.title ?? null, start: null, end: close > 0 ? close + 1 : i + s.url.length };
  });
}

// The app's markdown escapes punctuation (\.) and embeds product images;
// keep the words and links.
export function cleanMarkdown(md: string): string {
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)\s*/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~$])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function toResult(r: ChatGptResult, cost: number | null, raw: unknown): ProviderResult {
  const text = cleanMarkdown(r.markdown ?? "");
  const seen = new Set<string>();
  const sources = (r.sources ?? []).filter((s): s is { url: string; title?: string } => !!s.url && !seen.has(s.url) && !!seen.add(s.url));
  return {
    text,
    citations: placeCitations(text, sources),
    searchPerformed: (r.search_results?.length ?? 0) > 0 || (r.fan_out_queries?.length ?? 0) > 0 || sources.length > 0,
    model: r.model ? `chatgpt-app:${r.model}` : "chatgpt-app",
    costUsd: cost,
    raw,
  };
}

const forceSearch = () => process.env.DATAFORSEO_FORCE_WEB_SEARCH !== "0";

function chatGptTask(prompt: string, opts: CollectOptions) {
  return {
    keyword: prompt.slice(0, 2000),
    location_name: opts.market,
    language_code: languageOf(opts.locale),
    force_web_search: forceSearch(),
  };
}

export const dataForSeoChatGptAdapter: ProviderAdapter = {
  id: "chatgpt",
  defaultModel: () => "chatgpt-app",
  // Live method: one call, about two minutes. Used when the queue is off.
  async collect(prompt, opts) {
    const env = await dfs<ChatGptResult>("/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced", [chatGptTask(prompt, opts)]);
    const t = env.tasks?.[0];
    if (!t) throw new Error("DataForSEO returned no task");
    if (t.status_code >= 40000) throw new Error(`DataForSEO task ${t.status_code}: ${t.status_message}`);
    const r = t.result?.[0];
    if (!r) throw new Error("DataForSEO returned no result");
    return toResult(r, t.cost ?? env.cost ?? null, { task_id: t.id, result: r });
  },
  // Queue methods: standard (up to 45 min, cheapest) for scheduled scans,
  // priority (up to 5 min) when someone started the scan by hand.
  async submit(prompt, opts) {
    const priority = opts.urgent ? 2 : 1;
    const env = await dfs<unknown>("/v3/ai_optimization/chat_gpt/llm_scraper/task_post", [{ ...chatGptTask(prompt, opts), priority }], 30_000);
    const t = env.tasks?.[0];
    if (!t || t.status_code >= 40000) throw new Error(`DataForSEO could not queue the task: ${t?.status_code} ${t?.status_message ?? env.status_message}`);
    return { taskId: t.id, costUsd: t.cost ?? null };
  },
  async poll(taskId) {
    const env = await dfs<ChatGptResult>(`/v3/ai_optimization/chat_gpt/llm_scraper/task_get/advanced/${encodeURIComponent(taskId)}`, undefined, 30_000);
    const t = env.tasks?.[0];
    if (!t) return null;
    if (PENDING.has(t.status_code)) return null;
    if (t.status_code >= 40000) throw new Error(`DataForSEO task ${t.status_code}: ${t.status_message}`);
    const r = t.result?.[0];
    if (!r) return null;
    return toResult(r, null, { task_id: t.id, result: r });
  },
  pollDelayMs: (opts) => (opts.urgent ? 20_000 : 90_000),
  maxWaitMs: (opts) => (opts.urgent ? 20 * 60_000 : 90 * 60_000),
};

export const chatGptQueueEnabled = () => process.env.DATAFORSEO_CHATGPT_METHOD !== "live";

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

function googleAi(id: "google_ai_overview" | "google_ai_mode"): ProviderAdapter {
  return {
    id,
    defaultModel: () => (id === "google_ai_mode" ? "google-ai-mode" : "google-ai-overview"),
    async collect(prompt, opts) {
      const path = id === "google_ai_mode" ? "/v3/serp/google/ai_mode/live/advanced" : "/v3/serp/google/organic/live/advanced";
      const task: Record<string, unknown> = { keyword: prompt.slice(0, 700), location_name: opts.market, language_code: languageOf(opts.locale), device: "desktop" };
      if (id === "google_ai_overview") task.load_async_ai_overview = true;
      const env = await dfs<{ items?: DfsItem[]; check_url?: string }>(path, [task]);
      const t = env.tasks?.[0];
      if (!t) throw new Error("DataForSEO returned no task");
      if (t.status_code >= 40000) throw new Error(`DataForSEO task ${t.status_code}: ${t.status_message}`);
      const items = t.result?.[0]?.items ?? [];
      const blocks = items.filter((i) => isAnswerBlock(i.type));
      const refs: { url: string; title?: string }[] = [];
      collectRefs(blocks, refs);
      const seen = new Set<string>();
      const unique = refs.filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
      const text = blocks.map(textOf).filter(Boolean).join("\n\n");
      return {
        text,
        citations: placeCitations(text, unique),
        // An empty result means Google showed no AI answer for this query
        searchPerformed: blocks.length > 0,
        model: this.defaultModel(),
        costUsd: t.cost ?? env.cost ?? null,
        raw: { blocks, check_url: t.result?.[0]?.check_url },
      };
    },
  };
}

export const aiOverviewAdapter = googleAi("google_ai_overview");
export const aiModeAdapter = googleAi("google_ai_mode");
