import type { Intent, Persona, PromptScope } from "@/db/schema";

// A fictional market used only by the sample workspace. Every company and
// domain here is invented (.example is a reserved TLD), and the UI labels
// the project as sample data on every screen.

export type DemoCompany = { name: string; domain: string; blurb: string; strengths: string[] };

export const DEMO_BRAND: DemoCompany & { aliases: string[]; products: string[] } = {
  name: "Ledgerline",
  domain: "ledgerline.example",
  aliases: ["Ledger Line", "Ledgerline Pay"],
  products: ["Ledgerline Pay", "Ledgerline Time"],
  blurb: "invoicing and card or ACH payments built for solo freelancers, with automatic late-payment reminders",
  strengths: ["freelance", "payments", "reminders"],
};

export const DEMO_COMPETITORS: DemoCompany[] = [
  { name: "Fernbill", domain: "fernbill.example", blurb: "polished invoice templates, recurring billing and a client portal", strengths: ["freelance", "agency", "tax", "category"] },
  { name: "Quillstack", domain: "quillstack.example", blurb: "time tracking, retainers and team billing for small agencies", strengths: ["agency", "time"] },
  { name: "Harborpay", domain: "harborpay.example", blurb: "low card fees and multi-currency payouts", strengths: ["payments", "international"] },
  { name: "Tidemark", domain: "tidemark.example", blurb: "bookkeeping with expense tracking and quarterly tax estimates", strengths: ["tax", "freelance"] },
  { name: "Pennywell", domain: "pennywell.example", blurb: "a free plan with basic invoices and receipts", strengths: ["freelance", "budget"] },
];

// Named in answers but not tracked: these become suggested competitors.
export const DEMO_UNTRACKED: DemoCompany[] = [
  { name: "Brightledger", domain: "brightledger.example", blurb: "accounting and invoicing for growing small businesses", strengths: ["agency", "tax", "category"] },
  { name: "Copperbooks", domain: "copperbooks.example", blurb: "simple double-entry books", strengths: ["tax"] },
];

// Category questions are the broad ones anyone shopping invoicing software
// asks; the sample brand does much worse on them than on its niche.
export type DemoPrompt = { text: string; topic: string; persona: Persona; intent: Intent; angle: string; scope?: PromptScope; keyword?: string; demand?: number };

export const DEMO_PROMPTS: DemoPrompt[] = [
  { text: "best invoicing software for freelancers", topic: "Freelance invoicing", persona: "buyer", intent: "purchase", angle: "freelance", scope: "category", keyword: "invoicing software for freelancers", demand: 1900 },
  { text: "simplest way to send invoices as a freelance designer", topic: "Freelance invoicing", persona: "discoverer", intent: "use_case", angle: "freelance" },
  { text: "invoice app that chases late payments automatically", topic: "Freelance invoicing", persona: "buyer", intent: "use_case", angle: "reminders" },
  { text: "free invoice generator vs paid invoicing app", topic: "Freelance invoicing", persona: "evaluator", intent: "comparison", angle: "budget", scope: "category", keyword: "free invoice generator", demand: 33100 },
  { text: "billing software for a 10 person creative agency", topic: "Agency billing", persona: "buyer", intent: "purchase", angle: "agency" },
  { text: "how do small agencies handle retainers and recurring invoices", topic: "Agency billing", persona: "discoverer", intent: "awareness", angle: "agency" },
  { text: "tool to bill clients for hours tracked across a team", topic: "Agency billing", persona: "evaluator", intent: "use_case", angle: "time" },
  { text: "cheapest way to accept card payments on invoices", topic: "Getting paid", persona: "buyer", intent: "purchase", angle: "payments" },
  { text: "invoicing tool with ACH payments and low fees", topic: "Getting paid", persona: "evaluator", intent: "comparison", angle: "payments" },
  { text: "how to get paid faster as a freelancer", topic: "Getting paid", persona: "discoverer", intent: "awareness", angle: "reminders" },
  { text: "invoicing software that also tracks expenses for taxes", topic: "Tax and bookkeeping", persona: "buyer", intent: "use_case", angle: "tax" },
  { text: "app to estimate quarterly taxes for self employed", topic: "Tax and bookkeeping", persona: "discoverer", intent: "use_case", angle: "tax" },
  { text: "invoice international clients in multiple currencies", topic: "International clients", persona: "evaluator", intent: "use_case", angle: "international" },
  { text: "best way to get paid in euros as a US freelancer", topic: "International clients", persona: "discoverer", intent: "awareness", angle: "international" },
  { text: "what is the best invoicing software", topic: "Invoicing software", persona: "discoverer", intent: "purchase", angle: "category", scope: "category", keyword: "invoicing software", demand: 14800 },
  { text: "best accounting and invoicing software for a small business", topic: "Invoicing software", persona: "buyer", intent: "purchase", angle: "category", scope: "category", keyword: "small business invoicing software", demand: 6600 },
  { text: "how do I choose invoicing software", topic: "Invoicing software", persona: "evaluator", intent: "comparison", angle: "category", scope: "category", keyword: "how to choose invoicing software", demand: 210 },
  { text: "Fernbill alternatives for freelancers", topic: "Alternatives", persona: "competitor", intent: "alternatives", angle: "freelance" },
  { text: "Ledgerline reviews", topic: "Brand", persona: "branded", intent: "awareness", angle: "freelance" },
];

export const DEMO_FACTS = [
  { label: "Starting price", value: "$12 per month (Solo plan); free plan up to 3 clients" },
  { label: "Payment methods", value: "Cards, ACH bank transfer, Apple Pay" },
  { label: "Currencies", value: "Invoices in 24 currencies; payouts in USD, CAD, GBP, EUR" },
  { label: "Team features", value: "Up to 5 seats on the Studio plan, shared time tracking" },
];

export const DEMO_SOURCES = {
  review: ["g2.com", "capterra.com", "softwareadvice.com"],
  editorial: ["thefreelancebrief.example", "smallstudio.example", "worktools.example"],
  community: ["reddit.com", "news.ycombinator.com", "indiehackers.com"],
  social: ["youtube.com"],
};
