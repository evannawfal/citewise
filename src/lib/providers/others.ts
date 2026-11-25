import type { ProviderAdapter, ProviderCitation, ProviderResult } from "./types";
import { PermanentProviderError } from "./types";

async function postJson(url: string, body: unknown, headers: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  if (res.status === 401 || res.status === 403 || res.status === 400 || res.status === 404) {
    throw new PermanentProviderError(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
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
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  modelVersion?: string;
};

export const geminiAdapter: ProviderAdapter = {
  id: "gemini",
  defaultModel: () => process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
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
    const outTok = data.usageMetadata?.candidatesTokenCount ?? 0;
    return {
      text,
      citations,
      searchPerformed: (gm?.webSearchQueries?.length ?? 0) > 0,
      model: data.modelVersion ?? model,
      inputTokens: inTok,
      outputTokens: outTok,
      costUsd: (inTok * 0.3 + outTok * 2.5) / 1e6 + ((gm?.webSearchQueries?.length ?? 0) > 0 ? 0.035 : 0),
      raw: data,
    };
  },
};

// ---------------------------------------------------------------------------
// Perplexity chat completions with search results
// ---------------------------------------------------------------------------
export const perplexityAdapter: ProviderAdapter = {
  id: "perplexity",
  defaultModel: () => process.env.PERPLEXITY_MODEL ?? "sonar",
  async collect(prompt, opts) {
    const key = process.env.PERPLEXITY_API_KEY;
    if (!key) throw new PermanentProviderError("PERPLEXITY_API_KEY is not set");
    const model = opts.model ?? this.defaultModel();
    const data = await postJson(
      process.env.PERPLEXITY_URL ?? "https://api.perplexity.ai/chat/completions",
      { model, messages: [{ role: "user", content: prompt }] },
      { authorization: `Bearer ${key}` },
    );
    const text: string = data.choices?.[0]?.message?.content ?? "";
    const results: { url: string; title?: string }[] =
      data.search_results ?? (data.citations ?? []).map((u: string) => ({ url: u }));
    return {
      text,
      citations: results.map((r) => ({ url: r.url, title: r.title ?? null })),
      searchPerformed: results.length > 0,
      model: data.model ?? model,
      inputTokens: data.usage?.prompt_tokens ?? null,
      outputTokens: data.usage?.completion_tokens ?? null,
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
