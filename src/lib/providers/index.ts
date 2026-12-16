import type { PlatformId } from "@/db/schema";
import { defaultEngineModel } from "@/lib/engine-models";
import type { ProviderAdapter } from "./types";
import { openaiAdapter } from "./openai";
import { anthropicAdapter } from "./anthropic";
import { geminiAdapter, perplexityAdapter, copilotAdapter } from "./others";
import { aiModeAdapter, aiOverviewAdapter, dataForSeoChatGptAdapter, dataForSeoGeminiAdapter } from "./dataforseo";
import { demoAdapter } from "./demo";

// One fixed interface per provider (section 4.2). ChatGPT and Gemini can be
// read from the app or asked through the API, and the model says which. A
// sample project always uses the demo engine so it never spends money or
// claims to be real data.
export function adapterFor(platform: PlatformId, opts: { demo: boolean; model?: string }): ProviderAdapter {
  if (opts.demo || platform === "demo") return demoAdapter(platform);
  const model = opts.model ?? defaultEngineModel(platform);
  switch (platform) {
    case "chatgpt":
      return model === "chatgpt-app" ? dataForSeoChatGptAdapter : openaiAdapter;
    case "gemini":
      return model === "gemini-app" ? dataForSeoGeminiAdapter : geminiAdapter;
    case "claude":
      return anthropicAdapter;
    case "perplexity":
      return perplexityAdapter;
    case "google_ai_overview":
      return aiOverviewAdapter;
    case "google_ai_mode":
      return aiModeAdapter;
    case "copilot":
      return copilotAdapter;
  }
}

export * from "./types";
