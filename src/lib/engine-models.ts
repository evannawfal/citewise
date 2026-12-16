import type { Cadence, PlatformId } from "@/db/schema";
import { CADENCE_DAYS } from "@/lib/plans";

// The models (or collection routes) each engine can use, with what one answer
// costs. Prices were read from vendor pages in December 2026. Bright
// Data and DataForSEO prices are exact; the API ones assume two searches, 15,000 to 20,000 input
// tokens and about 1,200 output tokens, so treat them as a guide. What a scan
// really cost is recorded on its answers.

export type Credential = "brightdata" | "brightdata_serp" | "dataforseo" | "openai" | "gemini" | "perplexity" | "copilot" | "anthropic";

export type EngineModel = {
  id: string;
  label: string;
  method: string;
  note: string;
  needs: Credential;
  // US$ per answer. `manual` is for scans started by hand, where the faster
  // vendor queue costs more. null when the price is not known.
  usd: { scheduled: number; manual: number } | null;
};

const flat = (n: number) => ({ scheduled: n, manual: n });
// DataForSEO: standard queue for scheduled scans, priority for manual ones
const QUEUED = { scheduled: 0.0012, manual: 0.0024 };
const LIVE = flat(0.004);

// Bright Data charges the same either way, after 5,000 free a month
const BRIGHT = flat(0.0015);

type RealPlatform = Exclude<PlatformId, "demo">;

const CATALOG: Record<RealPlatform, EngineModel[]> = {
  chatgpt: [
    { id: "chatgpt-app-brightdata", label: "ChatGPT app (Bright Data)", method: "ChatGPT app answers via Bright Data", note: "Free for the first 5,000 answers a month, shared by all engines", needs: "brightdata", usd: BRIGHT },
    { id: "chatgpt-app", label: "ChatGPT app (DataForSEO)", method: "ChatGPT app answers via DataForSEO", note: "What people see in the app", needs: "dataforseo", usd: QUEUED },
    { id: "gpt-5.6-luna", label: "GPT-5.6 Luna (API)", method: "OpenAI Responses API with web search", note: "API answers, which differ from the app", needs: "openai", usd: flat(0.024) },
    { id: "gpt-5.4-mini", label: "GPT-5.4 mini (API)", method: "OpenAI Responses API with web search", note: "API answers, which differ from the app", needs: "openai", usd: flat(0.037) },
    { id: "gpt-5.5", label: "GPT-5.5 (API)", method: "OpenAI Responses API with web search", note: "API answers, which differ from the app", needs: "openai", usd: flat(0.131) },
  ],
  gemini: [
    { id: "gemini-app-brightdata", label: "Gemini app (Bright Data)", method: "Gemini app answers via Bright Data", note: "Free for the first 5,000 answers a month, shared by all engines. Not available for European markets", needs: "brightdata", usd: BRIGHT },
    { id: "gemini-app", label: "Gemini app (DataForSEO)", method: "Gemini app answers via DataForSEO", note: "What people see in the app", needs: "dataforseo", usd: QUEUED },
    { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (API)", method: "Gemini API with Google Search grounding", note: "Google bills every search; its terms limit analysing these results", needs: "gemini", usd: flat(0.046) },
  ],
  google_ai_overview: [
    { id: "google-ai-overview-brightdata", label: "Google results page (Bright Data)", method: "Google results page via Bright Data", note: "Free for the first 5,000 answers a month, shared by all engines. Some questions show no overview", needs: "brightdata_serp", usd: BRIGHT },
    { id: "google-ai-overview", label: "Google results page (DataForSEO)", method: "Google SERP via DataForSEO (licensed data vendor)", note: "Some questions show no overview", needs: "dataforseo", usd: QUEUED },
  ],
  google_ai_mode: [
    { id: "google-ai-mode-brightdata", label: "Google AI Mode (Bright Data)", method: "Google AI Mode via Bright Data", note: "Free for the first 5,000 answers a month, shared by all engines", needs: "brightdata", usd: BRIGHT },
    { id: "google-ai-mode", label: "Google AI Mode (DataForSEO)", method: "Google AI Mode via DataForSEO (licensed data vendor)", note: "What people see in AI Mode", needs: "dataforseo", usd: QUEUED },
  ],
  perplexity: [{ id: "perplexity/sonar", label: "Sonar (API)", method: "Perplexity Agent API with search", note: "API answers, which differ from the app", needs: "perplexity", usd: flat(0.0055) }],
  copilot: [
    { id: "copilot-search-brightdata", label: "Copilot Search (Bright Data)", method: "Copilot Search in Bing via Bright Data", note: "Free for the first 5,000 answers a month, shared by all engines. Cannot be set to a country", needs: "brightdata", usd: BRIGHT },
    { id: "copilot-search", label: "Your data vendor", method: "Copilot answers via a licensed data vendor", note: "Priced by the vendor you connect", needs: "copilot", usd: null },
  ],
  claude: [
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", method: "Anthropic Messages API with web search", note: "Cheapest; may name fewer small brands", needs: "anthropic", usd: flat(0.023) },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", method: "Anthropic Messages API with web search", note: "On Claude's free plan", needs: "anthropic", usd: flat(0.075) },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", method: "Anthropic Messages API with web search", note: "Paid plans only", needs: "anthropic", usd: flat(0.13) },
  ],
};

export function credentialSet(c: Credential): boolean {
  const e = process.env;
  switch (c) {
    case "brightdata":
      return !!e.BRIGHTDATA_API_KEY;
    case "brightdata_serp":
      return !!(e.BRIGHTDATA_API_KEY && e.BRIGHTDATA_SERP_ZONE);
    case "dataforseo":
      return !!(e.DATAFORSEO_LOGIN && e.DATAFORSEO_PASSWORD);
    case "openai":
      return !!e.OPENAI_API_KEY;
    case "gemini":
      return !!(e.GEMINI_API_KEY || e.GOOGLE_API_KEY);
    case "perplexity":
      return !!e.PERPLEXITY_API_KEY;
    case "copilot":
      return !!e.COPILOT_DATA_URL;
    case "anthropic":
      return !!e.ANTHROPIC_API_KEY;
  }
}

// Where ChatGPT answers come from when a project has not chosen. The app route
// costs a fraction of the API and is what buyers see. CHATGPT_SOURCE overrides.
function chatGptSource(): "brightdata" | "dataforseo" | "openai" {
  const forced = process.env.CHATGPT_SOURCE;
  if (forced === "openai" || forced === "dataforseo" || forced === "brightdata") return forced;
  if (credentialSet("brightdata")) return "brightdata";
  return credentialSet("dataforseo") ? "dataforseo" : "openai";
}

// The server's model for an engine, used by projects that have not chosen one.
export function defaultEngineModel(platform: PlatformId): string {
  const e = process.env;
  switch (platform) {
    case "chatgpt":
      return { brightdata: "chatgpt-app-brightdata", dataforseo: "chatgpt-app", openai: e.OPENAI_ANSWER_MODEL ?? "gpt-5.6-luna" }[chatGptSource()];
    case "gemini":
      // Setting GEMINI_MODEL asks for the API even when the app is available
      if (e.GEMINI_MODEL && credentialSet("gemini")) return e.GEMINI_MODEL;
      if (credentialSet("brightdata")) return "gemini-app-brightdata";
      return credentialSet("dataforseo") ? "gemini-app" : (e.GEMINI_MODEL ?? "gemini-3.5-flash-lite");
    case "perplexity":
      return e.PERPLEXITY_MODEL ?? "perplexity/sonar";
    case "claude":
      return e.ANTHROPIC_ANSWER_MODEL ?? "claude-sonnet-5-5";
    case "google_ai_overview":
      return credentialSet("brightdata_serp") ? "google-ai-overview-brightdata" : "google-ai-overview";
    case "google_ai_mode":
      return credentialSet("brightdata") ? "google-ai-mode-brightdata" : "google-ai-mode";
    case "copilot":
      // A collector someone set up on purpose wins
      return credentialSet("brightdata") && !credentialSet("copilot") ? "copilot-search-brightdata" : "copilot-search";
    case "demo":
      return "demo-sample";
  }
}

const API_CREDENTIAL: Partial<Record<PlatformId, Credential>> = { chatgpt: "openai", gemini: "gemini", perplexity: "perplexity", claude: "anthropic" };

// The details of a model, including one named only in an environment variable.
export function engineModel(platform: PlatformId, modelId: string): EngineModel | null {
  if (platform === "demo") return null;
  const known = CATALOG[platform].find((m) => m.id === modelId);
  if (known) {
    const live = known.needs === "dataforseo" && process.env.DATAFORSEO_CHATGPT_METHOD === "live";
    return live ? { ...known, usd: LIVE } : known;
  }
  const needs = API_CREDENTIAL[platform];
  if (!needs) return null;
  return { id: modelId, label: modelId, method: CATALOG[platform].find((m) => m.needs === needs)!.method, note: "Set on the server", needs, usd: null };
}

// The model a project's next scan uses. A choice whose credentials have since
// been removed falls back to the server default rather than failing the scan.
export function resolveEngineModel(platform: PlatformId, chosen: Partial<Record<PlatformId, string>> | null | undefined): string {
  const pick = chosen?.[platform];
  const m = pick ? engineModel(platform, pick) : null;
  if (m && credentialSet(m.needs)) return m.id;
  const def = defaultEngineModel(platform);
  const options = engineModelOptions(platform);
  return options.find((o) => o.id === def)?.available ? def : (options.find((o) => o.available)?.id ?? def);
}

// What the settings page offers: the catalog, plus the server default when an
// environment variable names something else.
export function engineModelOptions(platform: PlatformId): (EngineModel & { available: boolean })[] {
  if (platform === "demo") return [];
  const ids = CATALOG[platform].map((m) => m.id);
  const def = defaultEngineModel(platform);
  if (!ids.includes(def)) ids.push(def);
  return ids.flatMap((id) => {
    const m = engineModel(platform, id);
    return m ? [{ ...m, available: credentialSet(m.needs) }] : [];
  });
}

// Keep only choices the catalog knows, so a form cannot store any other id.
export function cleanEngineModels(raw: Partial<Record<PlatformId, string>>): Partial<Record<PlatformId, string>> {
  const out: Partial<Record<PlatformId, string>> = {};
  for (const [platform, id] of Object.entries(raw) as [PlatformId, string][]) {
    if (id && engineModelOptions(platform).some((m) => m.id === id)) out[platform] = id;
  }
  return out;
}

export const scansPerMonth = (cadence: Cadence) => {
  const days = CADENCE_DAYS[cadence];
  return days ? 30 / days : 0;
};
