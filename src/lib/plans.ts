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
  search_lookup: 10,
  lead_verified_email: 10,
  lead_verified_mobile: 20,
  email_draft: 2,
  social_reply: 5,
  slideshow: 10,
  prompt_suggestions: 0,
} as const;

// Chat is priced by the model time it uses: a message costs at least
// ask_message, and long ones 1 credit per this many dollars of model cost
// (credits sell for $0.017 to $0.024).
export const CHAT_USD_PER_CREDIT = 0.01;
export const chatCredits = (modelUsd: number) => Math.max(CREDIT_COSTS.ask_message, Math.ceil(modelUsd / CHAT_USD_PER_CREDIT - 1e-9));

// What each credit price covers, for the pricing endpoint and the usage page
export const CREDIT_COST_NOTES: { action: string; credits: number | string; description: string }[] = [
  { action: "Message the agent", credits: `${CREDIT_COSTS.ask_message} or more`, description: "Each chat message you send. Long answers cost 1 credit per cent of model time used" },
  { action: "Each tool the agent runs", credits: CREDIT_COSTS.ask_tool, description: "Reads, lookups and changes the agent makes while answering" },
  { action: "Search or lookup", credits: CREDIT_COSTS.search_lookup, description: "Web search, person lookup, social search run by the agent" },
  { action: "Lead with verified email", credits: CREDIT_COSTS.lead_verified_email, description: "Only charged when the address verifies" },
  { action: "Lead with verified mobile", credits: CREDIT_COSTS.lead_verified_mobile, description: "Only charged when a number is found" },
  { action: "Researched article", credits: `about ${CREDIT_COSTS.article_agent}`, description: "Outline, draft, linter and a second-model review. Held up front, charged only if a draft is saved" },
  { action: "Quick draft", credits: `about ${CREDIT_COSTS.article_quick}`, description: "One pass, no review" },
  { action: "Open a pull request", credits: CREDIT_COSTS.make_pr, description: "Charged only if the pull request opens" },
  { action: "Research again", credits: CREDIT_COSTS.research_rerun, description: "The first run is free. Charged only if the run succeeds" },
  { action: "Pitch or reply draft", credits: CREDIT_COSTS.pitch_draft, description: "Outreach email or community reply" },
  { action: "Personalized email", credits: CREDIT_COSTS.email_draft, description: "Per contact in a campaign. Sending is free" },
  { action: "Slideshow", credits: CREDIT_COSTS.slideshow, description: "Carousel script with captions" },
];

export const TOPUP_PACKS = [
  { credits: 500, usd: 12 },
  { credits: 1000, usd: 20 },
  { credits: 5000, usd: 90 },
  { credits: 10000, usd: 170 },
];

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

// Length of the trial a new workspace starts with
export const TRIAL_DAYS = 14;

export const DEFAULT_PLAN: PlanConfig = {
  promptCap: 50,
  cadence: "weekly",
  platforms: ["chatgpt", "gemini", "google_ai_overview", "google_ai_mode", "perplexity", "copilot"],
  monthlyCredits: 1000,
  claudeAddon: false,
};

// What the public site sells, in Canadian dollars a month. The app's own
// checkout still charges quote() below, in US dollars.
export const SERVICE_PLANS = [
  {
    id: "tracking",
    name: "Tracking and analysis",
    monthly: 900,
    summary: "We show you where you stand and what to change. Your team makes the changes.",
    includes: ["Tracking of your questions on six AI engines", "Your visibility next to your competitors", "An in-depth analytics report", "Suggested changes for your team to make"],
  },
  {
    id: "managed",
    name: "Done for you",
    monthly: 2500,
    summary: "We run all of it for you, personally, from tracking to changes on your site.",
    includes: ["Everything in Tracking and analysis", "Tracking and analysis handled by us", "Sitemapping for your website", "Changes made by us"],
  },
] as const;

export const cad = (n: number) => `CA$${n.toLocaleString("en-US")}`;

// Answers collected in 30 days for a plan: prompts x platforms x scans.
export function answersPerMonth(p: { promptCap: number; cadence: Cadence; platformCount: number }) {
  const days = CADENCE_DAYS[p.cadence];
  const scans = days ? 30 / days : 0;
  return Math.round(p.promptCap * p.platformCount * scans);
}

// Each band's rate applies only to the answers inside it, so a bigger plan
// never costs less than a smaller one.
const ANSWER_BANDS: [upTo: number, usdPerAnswer: number][] = [
  [2000, 0.025],
  [40000, 0.0055],
  [Infinity, 0.0045],
];

function answersPrice(answers: number) {
  let usd = 0;
  let from = 0;
  for (const [upTo, rate] of ANSWER_BANDS) {
    if (answers <= from) break;
    usd += (Math.min(answers, upTo) - from) * rate;
    from = upTo;
  }
  return usd;
}

// A transparent quote. `monthly` is the whole price, Claude add-on included;
// `claudeMonthly` is the part of it the add-on accounts for.
export function quote(p: { promptCap: number; cadence: Cadence; platformCount: number; credits: number; claude: boolean }) {
  const answers = answersPerMonth(p);
  const base = 99;
  const creditPrice = Math.max(0, (p.credits - 1000) / 1000) * 20;
  const claudePerAnswer = 0.022;
  const claudeAnswers = p.claude ? Math.round(answers / Math.max(1, p.platformCount)) : 0;
  const monthly = Math.round(base + answersPrice(answers) + creditPrice + claudeAnswers * claudePerAnswer);
  return { answers, monthly, claudeMonthly: Math.round(claudeAnswers * claudePerAnswer) };
}
