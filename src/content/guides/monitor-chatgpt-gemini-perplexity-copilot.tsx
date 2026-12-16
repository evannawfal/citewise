import Link from "next/link";
import { Table } from "@/components/site/article-table";
import type { PlatformId } from "@/db/schema";
import { ENGINES, engineName, num, VAYL } from "../facts";
import type { Guide } from "../types";
import { CHECKED, SRC } from "../vendors";

const NOTES: Partial<Record<PlatformId, string>> = {
  chatgpt: "Asked with web search on, from your project's country.",
  gemini: "Asked from your project's country. Not available for European markets.",
  google_ai_overview: "Google shows no overview for some questions. The record then says that none was shown.",
  google_ai_mode: "Asked in your project's country and language.",
  perplexity: "Searches the web from your project's country. The answer can differ from the one in the app.",
  copilot: "Read from AI Mode in Bing, the page that used to be called Copilot Search. It has no country setting, so it does not follow your market.",
  claude: `Optional on any plan. It takes the smallest one from US$${VAYL.weekly.monthly} to US$${VAYL.weeklyClaude.monthly} a month. The answer can differ from the one in the app.`,
};

// One scan of this page's own question in Vayl's workspace. "First" is the
// first company listed in the answer text, read by hand.
const RECORD = [
  ["ChatGPT", "Scrunch AI", "7"],
  ["Gemini", "Ahrefs", "5"],
  ["Google AI Overviews", "Promptmonitor", "6"],
  ["Google AI Mode", "OtterlyAI", "7"],
  ["Microsoft Copilot", "AI SEO Tracker", "5"],
];

const src = (s: { label: string; href: string }, text: string) => <a href={s.href}>{text}</a>;

export const monitorEngines: Guide = {
  kind: "guides",
  group: "Choosing a tool",
  slug: "monitor-chatgpt-gemini-perplexity-copilot",
  title: "Monitor ChatGPT, Gemini, Perplexity and Copilot",
  h1: "How to monitor ChatGPT, Gemini, Perplexity and Copilot with one tool",
  description: "Which AI SEO tools track all four engines, what Vayl records on each one, and why Microsoft's engine is the one to check before you buy.",
  blurb: "What Vayl records on each engine, which other tools cover all four, and why Microsoft's engine needs a second look",
  answer: `Vayl monitors ChatGPT, Gemini, Perplexity and Copilot, along with Google AI Overviews and AI Mode. Every plan includes all six, and Claude is optional. Vayl asks your buyers' questions on each engine and keeps every answer with its links. You see whether you were named, in what position, and whether you were recommended.`,
  published: "2026-12-16",
  updated: "2026-12-16",
  sections: [
    {
      title: "What does Vayl record on each engine?",
      body: (
        <>
          <p>
            Every record holds the question, the engine, the time, the full answer and the links in the order the engine gave them. Vayl then labels each company as recommended, neutral or negative, and you can correct a label you disagree with. The engines differ in a few ways that affect what you can conclude.
          </p>
          <Table
            caption="What to know about each engine Vayl tracks"
            head={["Engine", "What to know"]}
            rows={[...ENGINES, "claude" as const].map((id) => [engineName(id), NOTES[id]])}
            min={480}
            note="You can switch engines off for a project. The price is set for all six."
          />
          <p>A stored answer is one answer. People who ask the same question can see something else, because their account, location and earlier chats change the result.</p>
        </>
      ),
    },
    {
      title: "Do the engines agree with each other?",
      body: (
        <>
          <p>Often they don&apos;t. On December 16, 2026 we asked &quot;ai seo tool that monitors chatgpt gemini perplexity and copilot&quot; on five engines in our own workspace. Each one listed a different company first.</p>
          <Table
            caption="One question on five engines, December 16, 2026"
            head={["Engine", "Company listed first", "Links cited"]}
            rows={RECORD}
            min={460}
            note="One answer per engine, so this shows that engines differ. It does not rank the tools. Perplexity was not part of this scan."
          />
          <p>OtterlyAI was the only tracking tool named by all five. Vayl, which published this page, was named by none of them.</p>
          <p>
            The answers also got prices wrong. Copilot said Profound starts at US$99 a month and Gemini said US$399. Profound&apos;s {src(SRC.profoundPricing, "pricing page")} lists custom pricing only, and says its Starter and Growth plans were retired in September 2026. Open a vendor&apos;s own page before you trust a price in an AI answer.
          </p>
        </>
      ),
    },
    {
      title: "Which other tools cover all four?",
      body: (
        <>
          <p>We read each company&apos;s own pages on {CHECKED}. All the tools below list ChatGPT, Gemini and Perplexity. The differences are in Microsoft&apos;s engine and in how many engines the price covers.</p>
          <Table
            caption="Microsoft engine and engine allowance by tool"
            head={["Tool", "Microsoft's engine", "Engines in the price"]}
            youRow={0}
            rows={[
              ["Vayl", "AI Mode in Bing, shown as Copilot", <>All {VAYL.engines}, Claude extra</>],
              [src(SRC.otterlyEngines, "OtterlyAI"), "Bing AI Mode", <>You pick, and {src(SRC.otterlyPricing, "each engine uses credits")}</>],
              [src(SRC.peecPricing, "Peec AI"), "Bing AI Mode", "3 on listed plans, more for a fee"],
              [src(SRC.scrunchPricing, "Scrunch"), "Microsoft Copilot", "8 on the US$250 plan"],
              [src(SRC.athenaPricing, "AthenaHQ"), "Copilot", "5 on the free plan, 11 on the US$295 plan"],
              [src(SRC.ahrefsRadar, "Ahrefs Brand Radar"), <>Copilot in its help centre, not on its {src(SRC.ahrefsRadarPricing, "product page")}</>, "All it supports, paid by the check"],
              [src(SRC.semrushAi, "Semrush AI Visibility Toolkit"), "None listed", <>ChatGPT, Google AI, Gemini and Perplexity. {src(SRC.semrushData, "Your own prompts")} leave out Perplexity</>],
              [src(SRC.profoundPricing, "Profound"), "None listed", "Up to 11, custom pricing"],
            ]}
          />
          <p>
            AthenaHQ&apos;s free plan includes 300 credits and covers all four, which makes it a cheap way to look around. OtterlyAI and Peec AI ask daily on their entry plans, while Vayl&apos;s entry price is for weekly. Vayl suits a small marketing team that also wants the pages behind the answers and drafts of the fixes.
          </p>
        </>
      ),
    },
    {
      title: "Why does Copilot need a second look?",
      body: (
        <>
          <p>
            &quot;Copilot&quot; can mean the chat app people sign in to, or the AI answers inside Bing. In December 2026 OtterlyAI {src(SRC.otterlyChangelog, "stopped monitoring the Copilot app")}. It said the app now needs a Microsoft account, so an account&apos;s history can shape the answer. It tracks Bing AI Mode instead.
          </p>
          <p>Vayl reads the Bing page too. If your buyers mostly use Copilot inside Microsoft 365, no figure from that page describes what they see. Ask any vendor which of the two it records, and whether an account is signed in.</p>
        </>
      ),
    },
    {
      title: "How do you test a tool's coverage in a trial?",
      body: (
        <>
          <p>Five questions on six engines is 30 answers to collect by hand. That is enough to see whether a tool records what you see.</p>
          <ol>
            <li>Pick five questions that buyers ask before they know your name.</li>
            <li>Ask each one yourself on every engine, signed out where the engine allows it. Save the answers and the links.</li>
            <li>Run the same five in the tool on the same day, set to your country.</li>
            <li>Open each stored record. Look for the full answer, the date and the links. A score alone is not enough.</li>
            <li>Compare which companies were named. Some difference is normal, because two answers to the same question are rarely identical. Repeat the questions that disagree most.</li>
            <li>Check that a failed or empty answer is marked as one, because counting it as an absence lowers your numbers. Vayl leaves failed answers out of every percentage.</li>
          </ol>
        </>
      ),
    },
    {
      title: "How often should you ask, and what does it cost?",
      body: (
        <>
          <p>
            Vayl asks weekly, every other day or daily. {VAYL.questions} questions asked weekly on {VAYL.engines} engines is about {num(VAYL.weekly.answers)} answers a month, for US${VAYL.weekly.monthly} before tax. Asking daily collects about {num(VAYL.daily.answers)} answers for US${VAYL.daily.monthly}. The {VAYL.questions} questions are a total, so two projects would share them.
          </p>
          <p>
            Weekly is enough to see a trend over a quarter. Daily helps while you are changing pages. The <Link href="/guides/ai-visibility-pricing">price guide</Link> compares entry plans from six tools.
          </p>
        </>
      ),
    },
  ],
  faq: [
    { q: "Does Vayl track Claude?", a: `Yes, as an optional extra. It is not one of the ${VAYL.engines} engines in the standard price. Adding it takes the smallest plan from US$${VAYL.weekly.monthly} to US$${VAYL.weeklyClaude.monthly} a month before tax.` },
    { q: "Can each client or product have its own market?", a: "Yes. Market and language are set for each project. Every engine except Copilot uses the country you choose, and Gemini is not available for European markets." },
    { q: "Can I try it first?", a: `Yes. New workspaces start with a ${VAYL.trialDays}-day trial. Accounts open by request, and approved users sign in with Google.` },
    { q: "Will tracking make AI assistants mention us?", a: "No. Tracking shows what they say and which pages they cite. Nobody outside the engines controls the answers." },
  ],
  sources: [SRC.otterlyEngines, SRC.otterlyChangelog, SRC.otterlyPricing, SRC.peecPricing, SRC.scrunchPricing, SRC.athenaPricing, SRC.ahrefsRadar, SRC.ahrefsRadarPricing, SRC.semrushAi, SRC.semrushData, SRC.profoundPricing],
  related: [
    { label: "Vayl vs Semrush", href: "/compare/vayl-vs-semrush" },
    { label: "AI visibility tracking prices for small teams", href: "/guides/ai-visibility-pricing" },
    { label: "How tracking works in Vayl", href: "/product/tracking" },
    { label: "API, MCP server, GitHub and Webflow", href: "/product/integrations" },
  ],
  closing: "See your answers on all six engines",
};
