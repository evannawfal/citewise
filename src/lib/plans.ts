import type { Cadence, PlanConfig } from "@/db/schema";

// Credit prices for metered work. Scans are never charged; they run on the
// plan's cadence.
export const CREDIT_COSTS = {
  ask_message: 1,
  ask_tool: 1,
  research_rerun: 500,
  article_agent: 65,
  article_quick: 45,
  make_pr: 20,
  pitch_draft: 10,
  edit_request: 15,
} as const;

export type CreditKind = keyof typeof CREDIT_COSTS;

export const CADENCE_LABEL: Record<Cadence, string> = {
  weekly: "Weekly",
  every_other_day: "Every other day",
  daily: "Daily",
  manual: "Manual only",
};

export const CADENCE_DAYS: Record<Cadence, number | null> = {
  weekly: 7,
  every_other_day: 2,
  daily: 1,
  manual: null,
};

export const DEFAULT_PLAN: PlanConfig = {
  promptCap: 50,
  cadence: "weekly",
  platforms: ["chatgpt", "gemini", "google_ai_overview", "google_ai_mode", "perplexity", "copilot"],
  monthlyCredits: 1000,
  claudeAddon: false,
};

// Answers collected in 30 days for a plan: prompts x platforms x scans.
export function answersPerMonth(p: { promptCap: number; cadence: Cadence; platformCount: number }) {
  const days = CADENCE_DAYS[p.cadence];
  const scans = days ? 30 / days : 0;
  return Math.round(p.promptCap * p.platformCount * scans);
}

// A transparent quote. Price per tracked answer falls with volume; the
// constants are ours, set to land near the market's published tiers.
export function quote(p: { promptCap: number; cadence: Cadence; platformCount: number; credits: number; claude: boolean }) {
  const answers = answersPerMonth(p);
  const base = 99;
  const perAnswer = answers <= 2000 ? 0.025 : answers <= 40000 ? 0.0055 : 0.0045;
  const creditPrice = Math.max(0, (p.credits - 1000) / 1000) * 20;
  const claudePerAnswer = 0.022;
  const claudeAnswers = p.claude ? Math.round(answers / Math.max(1, p.platformCount)) : 0;
  const monthly = Math.round(base + answers * perAnswer + creditPrice + claudeAnswers * claudePerAnswer);
  return { answers, monthly, claudeMonthly: Math.round(claudeAnswers * claudePerAnswer) };
}
