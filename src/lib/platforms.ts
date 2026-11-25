import type { PlatformId } from "@/db/schema";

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
  { id: "chatgpt", label: "ChatGPT", short: "ChatGPT", requires: "DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD (or OPENAI_API_KEY)", method: "ChatGPT app answers via DataForSEO" },
  { id: "gemini", label: "Gemini", short: "Gemini", requires: "GEMINI_API_KEY", method: "Gemini API with Google Search grounding" },
  { id: "google_ai_overview", label: "Google AI Overviews", short: "AI Overviews", requires: "DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD", method: "Google SERP via DataForSEO (licensed data vendor)" },
  { id: "google_ai_mode", label: "Google AI Mode", short: "AI Mode", requires: "DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD", method: "Google AI Mode via DataForSEO (licensed data vendor)" },
  { id: "perplexity", label: "Perplexity", short: "Perplexity", requires: "PERPLEXITY_API_KEY", method: "Perplexity API with search" },
  { id: "copilot", label: "Microsoft Copilot", short: "Copilot", requires: "COPILOT_DATA_URL", method: "Copilot answers via a licensed data vendor" },
  { id: "claude", label: "Claude", short: "Claude", requires: "ANTHROPIC_API_KEY", method: "Anthropic Messages API with web search", addon: true },
  { id: "demo", label: "Demo engine", short: "Demo", requires: "nothing", method: "Generated sample answers for the demo workspace" },
];

export const REAL_PLATFORMS = PLATFORMS.filter((p) => p.id !== "demo");

export function platformInfo(id: string): PlatformInfo {
  const p = PLATFORMS.find((x) => x.id === id) ?? { id: id as PlatformId, label: id, short: id, requires: "", method: id };
  // ChatGPT is collected from the app via DataForSEO when its login is set,
  // otherwise through the OpenAI API (the label says which)
  if (id === "chatgpt" && !(process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD) && process.env.CHATGPT_SOURCE !== "dataforseo") {
    return { ...p, method: "OpenAI Responses API with web search" };
  }
  if (id === "chatgpt" && process.env.CHATGPT_SOURCE === "openai") return { ...p, method: "OpenAI Responses API with web search" };
  return p;
}

export function platformConfigured(id: PlatformId): boolean {
  const e = process.env;
  switch (id) {
    case "chatgpt":
      return !!e.OPENAI_API_KEY || !!(e.DATAFORSEO_LOGIN && e.DATAFORSEO_PASSWORD);
    case "gemini":
      return !!(e.GEMINI_API_KEY || e.GOOGLE_API_KEY);
    case "google_ai_overview":
    case "google_ai_mode":
      return !!(e.DATAFORSEO_LOGIN && e.DATAFORSEO_PASSWORD);
    case "perplexity":
      return !!e.PERPLEXITY_API_KEY;
    case "copilot":
      return !!e.COPILOT_DATA_URL;
    case "claude":
      return !!e.ANTHROPIC_API_KEY;
    case "demo":
      return true;
  }
}
