import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanEngineModels, defaultEngineModel, engineModelOptions, resolveEngineModel } from "@/lib/engine-models";
import { platformConfigured, platformInfo } from "@/lib/platforms";
import { adapterFor } from "@/lib/providers";
import { dataForSeoChatGptAdapter, dataForSeoGeminiAdapter } from "@/lib/providers/dataforseo";
import { openaiAdapter } from "@/lib/providers/openai";
import { geminiAdapter, perplexityAdapter } from "@/lib/providers/others";

const KEYS = ["BRIGHTDATA_API_KEY", "BRIGHTDATA_SERP_ZONE", "COPILOT_DATA_URL", "DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD", "DATAFORSEO_CHATGPT_METHOD", "CHATGPT_SOURCE", "OPENAI_API_KEY", "OPENAI_ANSWER_MODEL", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GEMINI_MODEL", "ANTHROPIC_API_KEY", "ANTHROPIC_ANSWER_MODEL", "PERPLEXITY_API_KEY", "PERPLEXITY_MODEL", "PERPLEXITY_URL"];
const dfs = () => {
  vi.stubEnv("DATAFORSEO_LOGIN", "l");
  vi.stubEnv("DATAFORSEO_PASSWORD", "p");
};

beforeEach(() => KEYS.forEach((k) => vi.stubEnv(k, undefined)));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("choosing an engine's model", () => {
  it("prefers the app over the API when DataForSEO is connected", () => {
    vi.stubEnv("OPENAI_API_KEY", "k");
    vi.stubEnv("GEMINI_API_KEY", "k");
    expect([defaultEngineModel("chatgpt"), defaultEngineModel("gemini")]).toEqual(["gpt-5.6-luna", "gemini-3.5-flash-lite"]);
    dfs();
    expect([defaultEngineModel("chatgpt"), defaultEngineModel("gemini")]).toEqual(["chatgpt-app", "gemini-app"]);
  });

  it("puts Bright Data first, and AI Overviews only once its zone is set", () => {
    dfs();
    vi.stubEnv("BRIGHTDATA_API_KEY", "k");
    expect((["chatgpt", "gemini", "google_ai_mode", "copilot", "google_ai_overview"] as const).map((p) => resolveEngineModel(p, {}))).toEqual(["chatgpt-app-brightdata", "gemini-app-brightdata", "google-ai-mode-brightdata", "copilot-search-brightdata", "google-ai-overview"]);
    vi.stubEnv("BRIGHTDATA_SERP_ZONE", "z");
    expect(resolveEngineModel("google_ai_overview", {})).toBe("google-ai-overview-brightdata");
    // A project that picked DataForSEO moves over when that login is removed
    expect(resolveEngineModel("chatgpt", { chatgpt: "chatgpt-app" })).toBe("chatgpt-app");
    vi.stubEnv("DATAFORSEO_LOGIN", undefined);
    expect(resolveEngineModel("chatgpt", { chatgpt: "chatgpt-app" })).toBe("chatgpt-app-brightdata");
  });

  it("uses the project's choice, and the default once its key is gone", () => {
    dfs();
    vi.stubEnv("OPENAI_API_KEY", "k");
    expect(resolveEngineModel("chatgpt", { chatgpt: "gpt-5.4-mini" })).toBe("gpt-5.4-mini");
    vi.stubEnv("OPENAI_API_KEY", undefined);
    expect(resolveEngineModel("chatgpt", { chatgpt: "gpt-5.4-mini" })).toBe("chatgpt-app");
  });

  it("falls back to a route that works when the default has no key", () => {
    dfs();
    vi.stubEnv("CHATGPT_SOURCE", "openai");
    expect(platformConfigured("chatgpt")).toBe(true);
    expect(resolveEngineModel("chatgpt", {})).toBe("chatgpt-app");
  });

  it("offers a model set in the environment and drops unknown ids", () => {
    vi.stubEnv("ANTHROPIC_ANSWER_MODEL", "claude-next");
    expect(engineModelOptions("claude").map((m) => m.id)).toContain("claude-next");
    expect(cleanEngineModels({ claude: "claude-next", chatgpt: "nope", gemini: "" })).toEqual({ claude: "claude-next" });
  });

  it("sends each model to the adapter that serves it", () => {
    expect(adapterFor("chatgpt", { demo: false, model: "chatgpt-app" })).toBe(dataForSeoChatGptAdapter);
    expect(adapterFor("chatgpt", { demo: false, model: "gpt-5.5" })).toBe(openaiAdapter);
    expect(adapterFor("gemini", { demo: false, model: "gemini-app" })).toBe(dataForSeoGeminiAdapter);
    for (const p of ["chatgpt", "gemini", "google_ai_mode", "copilot", "google_ai_overview"] as const) {
      const id = engineModelOptions(p)[0].id;
      expect(adapterFor(p, { demo: false, model: id }).defaultModel()).toBe(id);
    }
    // Scans frozen before the switch finish on the route they started with
    expect(adapterFor("gemini", { demo: false, model: "gemini-2.5-flash" })).toBe(geminiAdapter);
  });

  it("labels an answer by the route it came from", () => {
    expect(platformInfo("chatgpt", "chatgpt-app:gpt-5").method).toContain("DataForSEO");
    expect(platformInfo("chatgpt", "gpt-5.4-mini-2026-03-01").method).toContain("OpenAI");
  });
});

describe("API adapters", () => {
  const respond = (json: unknown) => {
    const f = vi.fn(async (...args: [string, RequestInit?]) => (void args, new Response(JSON.stringify(json))));
    vi.stubGlobal("fetch", f);
    return f;
  };
  const opts = { locale: "en-US", market: "United States" };

  it("asks Perplexity's Agent API and maps its sources", async () => {
    vi.stubEnv("PERPLEXITY_API_KEY", "k");
    const f = respond({
      model: "perplexity/sonar",
      status: "completed",
      output: [
        { type: "search_results", results: [{ id: 1, url: "https://a.com", title: "A" }, { id: 2, url: "https://b.com" }, { id: 3, url: "https://a.com" }] },
        { type: "message", content: [{ type: "output_text", text: "Try Wave [1]." }] },
      ],
      usage: { input_tokens: 10, output_tokens: 5, cost: { total_cost: 0.004 } },
    });
    const r = await perplexityAdapter.collect("best invoicing app", { ...opts, model: "sonar" });
    expect(f.mock.calls[0][0]).toBe("https://api.perplexity.ai/v1/agent");
    expect(JSON.parse(String(f.mock.calls[0][1]!.body))).toMatchObject({ model: "perplexity/sonar", input: "best invoicing app", tools: [{ type: "web_search" }] });
    expect(r).toMatchObject({ text: "Try Wave [1].", costUsd: 0.004, searchPerformed: true });
    expect(r.citations.map((c) => [c.url, c.end])).toEqual([["https://a.com", 12], ["https://b.com", null]]);
  });

  it("bills Gemini per search and counts thinking", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    respond({
      modelVersion: "gemini-3.5-flash-lite",
      candidates: [{ content: { parts: [{ text: "Wave." }] }, groundingMetadata: { webSearchQueries: ["a", "b", "c"] } }],
      usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 1000, thoughtsTokenCount: 500 },
    });
    const r = await geminiAdapter.collect("best invoicing app", opts);
    expect(r.costUsd).toBeCloseTo(0.04581, 5);
  });
});
