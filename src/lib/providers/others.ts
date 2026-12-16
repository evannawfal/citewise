import type { ProviderAdapter, ProviderCitation, ProviderResult } from "./types";
import { PermanentProviderError, VendorAccountError } from "./types";
import { countryFromLocale } from "./openai";
import { GEMINI_SEARCH_USD, tokenCost } from "@/lib/pricing";

async function postJson(url: string, body: unknown, headers: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  const msg = `HTTP ${res.status}: ${text.slice(0, 300)}`;
  // Google reports a bad key as a bad request
  if ([401, 402, 403].includes(res.status) || (res.status === 400 && /API key not valid/i.test(text))) throw new VendorAccountError(msg);
  if (res.status === 400 || res.status === 404) throw new PermanentProviderError(msg);
  if (!res.ok) throw new Error(msg);
  return JSON.parse(text);
}

// Gemini grounding returns redirect links; resolve them to the real page so
// domains can be classified. Unresolved links are kept as returned.
async function resolveRedirect(url: string): Promise<string> {
  if (!url.includes("grounding-api-redirect")) return url;
  try {
    const r = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(8000) });
    return r.headers.get("location") ?? url;
  } catch {
    return url;
  }
}

// ---------------------------------------------------------------------------
// Gemini API with Google Search grounding
// ---------------------------------------------------------------------------
type GeminiResponse = {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    groundingMetadata?: {
      webSearchQueries?: string[];
      groundingChunks?: { web?: { uri?: string; title?: string } }[];
      groundingSupports?: { segment?: { startIndex?: number; endIndex?: number }; groundingChunkIndices?: number[] }[];
    };
  }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  modelVersion?: string;
};

export const geminiAdapter: ProviderAdapter = {
  id: "gemini",
  defaultModel: () => process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
  async collect(prompt, opts): Promise<ProviderResult> {
    const key = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
    if (!key) throw new PermanentProviderError("GEMINI_API_KEY is not set");
    const model = opts.model ?? this.defaultModel();
    const data: GeminiResponse = await postJson(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      { contents: [{ role: "user", parts: [{ text: prompt }] }], tools: [{ google_search: {} }] },
      { "x-goog-api-key": key },
    );
    const cand = data.candidates?.[0];
    const text = (cand?.content?.parts ?? []).map((p) => p.text ?? "").join("");
    const gm = cand?.groundingMetadata;
    const chunks = gm?.groundingChunks ?? [];
    const resolved = await Promise.all(chunks.slice(0, 30).map((c) => resolveRedirect(c.web?.uri ?? "")));
    const citations: ProviderCitation[] = [];
    chunks.slice(0, 30).forEach((c, i) => {
      if (!resolved[i]) return;
      const support = gm?.groundingSupports?.find((s) => s.groundingChunkIndices?.includes(i));
      citations.push({ url: resolved[i], title: c.web?.title, start: support?.segment?.startIndex ?? null, end: support?.segment?.endIndex ?? null });
    });
    const inTok = data.usageMetadata?.promptTokenCount ?? 0;
    // Thinking is billed as output
    const outTok = (data.usageMetadata?.candidatesTokenCount ?? 0) + (data.usageMetadata?.thoughtsTokenCount ?? 0);
    const searches = gm?.webSearchQueries?.length ?? 0;
    const tokens = tokenCost(data.modelVersion ?? model, { input: inTok, output: outTok });
    return {
      text,
      citations,
      searchPerformed: searches > 0,
      model: data.modelVersion ?? model,
      inputTokens: inTok,
      outputTokens: outTok,
      // Each search is billed; the monthly free searches are not subtracted
      costUsd: tokens == null ? null : tokens + searches * GEMINI_SEARCH_USD,
      raw: data,
    };
  },
};

// ---------------------------------------------------------------------------
// Perplexity Agent API with search. It replaced the Sonar chat endpoint, which
// Perplexity stopped supporting on 27 September 2026.
// ---------------------------------------------------------------------------
type PerplexityResponse = {
  model?: string;
  status?: string;
  error?: { message?: string } | null;
  output?: {
    type: string;
    results?: { id?: number; url?: string; title?: string | null }[];
    content?: { type?: string; text?: string }[];
  }[];
  usage?: { input_tokens?: number; output_tokens?: number; cost?: { total_cost?: number } };
};

// Scans queued before the switch, and older settings, still say "sonar", which
// the Agent API rejects.
const agentModel = (m: string) => (m.startsWith("sonar") ? "perplexity/sonar" : m);

export const perplexityAdapter: ProviderAdapter = {
  id: "perplexity",
  defaultModel: () => process.env.PERPLEXITY_MODEL ?? "perplexity/sonar",
  async collect(prompt, opts) {
    const key = process.env.PERPLEXITY_API_KEY;
    if (!key) throw new PermanentProviderError("PERPLEXITY_API_KEY is not set");
    const model = agentModel(opts.model ?? this.defaultModel());
    const data: PerplexityResponse = await postJson(
      process.env.PERPLEXITY_URL ?? "https://api.perplexity.ai/v1/agent",
      { model, input: prompt, tools: [{ type: "web_search", user_location: { country: countryFromLocale(opts.locale) } }] },
      { authorization: `Bearer ${key}` },
    );
    if (data.status === "failed") throw new Error(`Perplexity: ${data.error?.message ?? "the request failed"}`);
    const output = data.output ?? [];
    const text = output
      .filter((o) => o.type === "message")
      .flatMap((o) => o.content ?? [])
      .map((c) => c.text ?? "")
      .join("");
    const citations: ProviderCitation[] = [];
    const seen = new Set<string>();
    for (const r of output.filter((o) => o.type === "search_results").flatMap((o) => o.results ?? [])) {
      if (!r.url || seen.has(r.url)) continue;
      seen.add(r.url);
      // The answer marks its sources as [1] or [web:1]
      const m = r.id == null ? null : new RegExp(`\\[(?:web:)?${r.id}\\]`).exec(text);
      citations.push({ url: r.url, title: r.title ?? null, start: null, end: m ? m.index + m[0].length : null });
    }
    return {
      text,
      citations,
      searchPerformed: citations.length > 0,
      model: data.model ?? model,
      inputTokens: data.usage?.input_tokens ?? null,
      outputTokens: data.usage?.output_tokens ?? null,
      costUsd: data.usage?.cost?.total_cost ?? null,
      raw: data,
    };
  },
};

// ---------------------------------------------------------------------------
// Copilot: no official answer API. Point COPILOT_DATA_URL at a licensed vendor
// or your own collector that accepts {prompt, locale, market} and returns
// {text, citations: [{url, title}], model}.
// ---------------------------------------------------------------------------
export const copilotAdapter: ProviderAdapter = {
  id: "copilot",
  defaultModel: () => "copilot-search",
  async collect(prompt, opts) {
    const url = process.env.COPILOT_DATA_URL;
    if (!url) throw new PermanentProviderError("COPILOT_DATA_URL is not set");
    const data = await postJson(url, { prompt, locale: opts.locale, market: opts.market }, process.env.COPILOT_DATA_TOKEN ? { authorization: `Bearer ${process.env.COPILOT_DATA_TOKEN}` } : {});
    return {
      text: data.text ?? "",
      citations: (data.citations ?? []).map((c: { url: string; title?: string }) => ({ url: c.url, title: c.title ?? null })),
      searchPerformed: data.searchPerformed ?? null,
      model: data.model ?? "copilot-search",
      raw: data,
    };
  },
};
