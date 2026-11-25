import type { PlatformId } from "@/db/schema";
import type { ProviderAdapter } from "./types";
import { openaiAdapter } from "./openai";
import { anthropicAdapter } from "./anthropic";
import { geminiAdapter, perplexityAdapter, copilotAdapter } from "./others";
import { aiModeAdapter, aiOverviewAdapter, dataForSeoChatGptAdapter, dataForSeoConfigured } from "./dataforseo";
import { demoAdapter } from "./demo";

// Where ChatGPT answers come from. The DataForSEO route collects answers from
// the ChatGPT app itself for a fraction of a cent; the OpenAI API route is the
// fallback when no DataForSEO login is set. CHATGPT_SOURCE overrides.
export function chatGptSource(): "dataforseo" | "openai" {
  const forced = process.env.CHATGPT_SOURCE;
  if (forced === "openai" || forced === "dataforseo") return forced;
  return dataForSeoConfigured() ? "dataforseo" : "openai";
}

const REAL: Record<Exclude<PlatformId, "demo" | "chatgpt">, ProviderAdapter> = {
  claude: anthropicAdapter,
  gemini: geminiAdapter,
  perplexity: perplexityAdapter,
  google_ai_overview: aiOverviewAdapter,
  google_ai_mode: aiModeAdapter,
  copilot: copilotAdapter,
};

// One fixed interface per provider (section 4.2). A sample project always
// uses the demo engine so it never spends money or claims to be real data.
export function adapterFor(platform: PlatformId, opts: { demo: boolean }): ProviderAdapter {
  if (opts.demo || platform === "demo") return demoAdapter(platform);
  if (platform === "chatgpt") return chatGptSource() === "dataforseo" ? dataForSeoChatGptAdapter : openaiAdapter;
  return REAL[platform];
}

export * from "./types";
