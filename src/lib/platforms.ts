import type { PlatformId } from "@/db/schema";
import { defaultEngineModel, engineModel, engineModelOptions } from "@/lib/engine-models";

export type PlatformInfo = {
  id: PlatformId;
  label: string;
  short: string;
  // What has to be configured for real collection
  requires: string;
  // How answers are collected, shown beside every metric (NF04)
  method: string;
  addon?: boolean;
};

export const PLATFORMS: PlatformInfo[] = [
  { id: "chatgpt", label: "ChatGPT", short: "ChatGPT", requires: "BRIGHTDATA_API_KEY (or DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD, or OPENAI_API_KEY)", method: "ChatGPT app answers via Bright Data" },
  { id: "gemini", label: "Gemini", short: "Gemini", requires: "BRIGHTDATA_API_KEY (or DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD, or GEMINI_API_KEY)", method: "Gemini app answers via Bright Data" },
  { id: "google_ai_overview", label: "Google AI Overviews", short: "AI Overviews", requires: "BRIGHTDATA_API_KEY and BRIGHTDATA_SERP_ZONE (or DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD)", method: "Google results page via Bright Data" },
  { id: "google_ai_mode", label: "Google AI Mode", short: "AI Mode", requires: "BRIGHTDATA_API_KEY (or DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD)", method: "Google AI Mode via Bright Data" },
  { id: "perplexity", label: "Perplexity", short: "Perplexity", requires: "PERPLEXITY_API_KEY", method: "Perplexity Agent API with search" },
  { id: "copilot", label: "Microsoft Copilot", short: "Copilot", requires: "BRIGHTDATA_API_KEY (or COPILOT_DATA_URL)", method: "Copilot Search in Bing via Bright Data" },
  { id: "claude", label: "Claude", short: "Claude", requires: "ANTHROPIC_API_KEY", method: "Anthropic Messages API with web search", addon: true },
  { id: "demo", label: "Demo engine", short: "Demo", requires: "nothing", method: "Generated sample answers for the demo workspace" },
];

export const REAL_PLATFORMS = PLATFORMS.filter((p) => p.id !== "demo");

// `model` is the one an answer came from or a project uses; without it the
// method describes the server default.
export function platformInfo(id: string, model?: string | null): PlatformInfo {
  const p = PLATFORMS.find((x) => x.id === id);
  if (!p) return { id: id as PlatformId, label: id, short: id, requires: "", method: id };
  // Stored app answers carry the version after a colon ("chatgpt-app:gpt-5")
  const m = engineModel(p.id, model?.split(":")[0] || defaultEngineModel(p.id));
  return m ? { ...p, method: m.method } : p;
}

// An engine can be scanned when any of its routes has credentials;
// resolveEngineModel then picks one that does.
export function platformConfigured(id: PlatformId): boolean {
  if (id === "demo") return true;
  return engineModelOptions(id).some((m) => m.available);
}
