import { Table } from "@/components/site/article-table";
import { num, VAYL } from "../facts";
import type { Comparison } from "../types";
import { CHECKED, SRC } from "../vendors";

const src = (s: { label: string; href: string }, text: string) => <a href={s.href}>{text}</a>;

export const vaylVsSemrush: Comparison = {
  kind: "compare",
  rival: "Semrush",
  slug: "vayl-vs-semrush",
  title: "Vayl vs Semrush for AI visibility",
  h1: "Vayl vs Semrush for tracking AI answers",
  description: "How Vayl and Semrush differ on AI engines, price, evidence, data sources and reporting, with links to Semrush's own pages and when to choose each.",
  blurb: "A dedicated AI answer tracker next to a full SEO suite with AI visibility added",
  answer:
    "Choose Semrush if you need keyword research, backlinks, Google rank tracking and AI visibility in one suite. Choose Vayl if you mainly want to see how six AI engines answer your buyers, read every stored answer, and send drafted fixes to your site for review. Vayl publishes this page, so check it against the links.",
  published: "2026-12-16",
  updated: "2026-12-16",
  verdict: {
    vayl: [
      "You want Perplexity and Microsoft's engine asked your own questions.",
      "You want a drafted page or fix to arrive as a pull request or a Webflow draft.",
      "Several people need access and you don't want to pay for each one.",
    ],
    rival: [
      "You also do keyword research, link building and Google rank tracking.",
      "You send clients scheduled, PDF or white-label reports.",
      "You need daily tracking in many countries, or single sign-on and audit logs on its Enterprise plan.",
    ],
  },
  sections: [
    {
      title: "Side by side",
      body: (
        <Table
          caption="Vayl and Semrush compared"
          head={["", "Vayl", "Semrush"]}
          youCol={1}
          min={540}
          note={`Semrush's facts come from its own pages, read on ${CHECKED}. Prices are before tax.`}
          rows={[
            ["Built for", "Marketing teams that want to track and change AI answers", "SEO and marketing teams that want search and AI in one suite"],
            ["Entry price", `${VAYL.price} a month, with an in-depth report and suggested changes`, <>{src(SRC.semrushAi, "US$99 a month per domain")}, billed yearly, for the AI toolkit alone</>],
            ["Your own questions at that price", `${VAYL.questions}, asked weekly`, "25, asked daily"],
            ["Engines for your own questions", "ChatGPT, Gemini, AI Overviews, AI Mode, Perplexity and Copilot, with Claude as an extra", <>{src(SRC.semrushData, "ChatGPT Search, Gemini, AI Overviews and AI Mode")}</>],
            ["Research beyond your own questions", "Suggested questions, with Google search volume for each", <>{src(SRC.semrushData, "Over 317 million prompts")} you can search by topic or brand</>],
            ["Keywords, backlinks, Google ranks", "No", <>{src(SRC.semrushFeatures, "Yes")}</>],
            ["Site audit", "Checks whether AI crawlers can reach and read your site", <>{src(SRC.semrushFeatures, "Full technical audit")}, with AI crawler checks</>],
            ["Drafts and publishing", "Drafts pages and fixes, then opens a pull request or a Webflow draft", <>{src(SRC.semrushFeatures, "Content Toolkit")} checks drafts for AI search, sold separately</>],
            ["Reports", "CSV and Markdown files from the chat agent, and an API. No PDF or white-label reports", <>{src(SRC.semrushTracking, "Excel, CSV, Google Sheets and PDF")}, with scheduled exports</>],
            ["API and MCP", `REST API with ${VAYL.operations} operations, and an MCP server`, <>{src(SRC.semrushPricing, "MCP from the Starter plan, API from Advanced")}</>],
            ["Extra people", "No charge per person", <>{src(SRC.semrushToolkit, "US$99 a month for each extra user")} of the AI toolkit</>],
            ["Trial", `${VAYL.trialDays} days, after your access request is approved`, <>{src(SRC.semrushPricing, "Free trial")} on SEO, Starter and Pro+, but {src(SRC.semrushToolkit, "none for the AI toolkit alone")}</>],
          ]}
        />
      ),
    },
    {
      title: "Do you need an AI SEO platform or a traditional one?",
      body: (
        <>
          <p>A traditional SEO platform tells you which searches have demand, who links to you and where your pages rank. An AI answer tracker tells you what an assistant says when a buyer asks for advice, and which pages it used.</p>
          <p>Semrush now does both, and its strength is the first. Vayl only does the second, and then helps you act on it. If you have no SEO tool yet and organic search matters to you, start with the suite.</p>
        </>
      ),
    },
    {
      title: "Which one shows the evidence behind each answer?",
      body: (
        <>
          <p>
            Both do. Semrush&apos;s {src(SRC.semrushMeasure, "full response view")} shows the answer, the brands in it, the cited URLs, the platform and the date. Its Sources tab lists every page cited for your prompts.
          </p>
          <p>Vayl stores the whole answer with its links in order, and gives the reason for each label, such as why a company counts as recommended. You can correct a label, and the percentages use your correction.</p>
          <h3>&quot;Position&quot; means different things</h3>
          <p>
            In Semrush, position is {src(SRC.semrushTracking, "where your site appears among the cited sources")}. In Vayl, it is where your company is named in the answer. You can be cited first and never be named, so don&apos;t put the two numbers on one chart.
          </p>
        </>
      ),
    },
    {
      title: "Which has official or licensed data sources?",
      body: (
        <>
          <p>
            Semrush says more about this than we do. Its {src(SRC.semrushData, "data page")} says answers in its prompt database come from real requests and not from model APIs. It says the prompts come from clickstream data and Google keyword data. The page does not call the AI answers official or licensed.
          </p>
          <p>Vayl does not publish a collection method for each engine. If your buying rules require one, ask us before you start a trial, or choose a vendor that documents it.</p>
        </>
      ),
    },
    {
      title: "Which is easier for a marketing team?",
      body: (
        <>
          <p>
            Semrush is quicker to get into, because you can sign up without waiting. To track your own prompts you {src(SRC.semrushTracking, "choose one engine, a location and a language")} for each campaign, then add prompts. People who know its rank tracker will recognise the screens.
          </p>
          <p>Vayl accounts open by request, so there is a wait. After that you enter your website, edit the questions and competitors it suggests, and run the first scan on all your engines together. Nobody needs to write code until you connect GitHub or the API.</p>
        </>
      ),
    },
    {
      title: "What would 50 questions cost?",
      body: (
        <>
          <Table
            caption="Monthly cost of tracking about 50 questions for one person"
            head={["Plan", "Questions", "Asked", "A month"]}
            youRow={0}
            min={440}
            rows={[
              ["Vayl", `${VAYL.questions}`, "Weekly", VAYL.price],
              ["Semrush AI toolkit plus 50 prompts", "75", "Daily", "US$159 (US$99 + US$60)"],
              ["Semrush Starter, with SEO tools", "50", "Daily", "US$199, or US$165.17 billed yearly"],
            ]}
            note={
              <>
                From Semrush&apos;s {src(SRC.semrushPricing, "pricing page")} and {src(SRC.semrushToolkit, "toolkit limits")}. Vayl&apos;s price is in Canadian dollars and covers {VAYL.engines} engines, a report and suggested changes.
              </>
            }
          />
          <p>Ask Semrush whether one prompt on three engines uses one prompt or three. It decides how far 50 goes. In Vayl, a question counts once however many engines it runs on, and the limit is shared by all your projects.</p>
          <p>A second person adds US$99 a month to the Semrush AI toolkit and nothing to Vayl. Semrush costs much less if you only want the software, and Starter includes an SEO suite that Vayl doesn&apos;t replace.</p>
        </>
      ),
    },
    {
      title: "How do you compare accuracy and reporting?",
      body: (
        <>
          <p>Use the same ten questions in both, on ChatGPT and Gemini, for two weeks.</p>
          <ol>
            <li>Open five stored answers in each tool and check that the named companies match the text.</li>
            <li>Look for the count behind a percentage. Three mentions in four answers and 300 in 400 are both 75%.</li>
            <li>Ask each tool for the report you would send your manager. Note what you had to rebuild by hand.</li>
          </ol>
          <p>
            Vayl shows about {num(VAYL.weeklyAnswers)} answers a month for {VAYL.questions} questions asked weekly and prints the count beside every percentage. Semrush is the better fit if the report itself is the product, because it can schedule and brand one.
          </p>
        </>
      ),
    },
    {
      title: "Can you use both?",
      body: (
        <p>
          Yes. Semrush&apos;s {src(SRC.semrushPricing, "SEO plan")} is US$139 a month, or US$117.33 billed yearly, and covers keywords, ranks and audits. Vayl can then track the AI answers and draft the fixes. Skip the Semrush AI bundle in that case, or you pay for prompts twice.
        </p>
      ),
    },
    {
      title: "How do you switch from Semrush to Vayl?",
      body: (
        <ol>
          <li>Export your prompts from Prompt Tracking as {src(SRC.semrushTracking, "a CSV or Excel file")}.</li>
          <li>Paste them into Vayl, one per line, and add your competitors. Use one project for each country.</li>
          <li>Run both for two to four weeks. The two tools count differently, so you need a new baseline.</li>
          <li>Download the history you want to keep, because it does not move to Vayl.</li>
          <li>
            Cancel the part you no longer use. Semrush says you can {src(SRC.semrushPricing, "cancel at any time")} unless you signed custom terms.
          </li>
        </ol>
      ),
    },
  ],
  faq: [
    { q: "Is Vayl a replacement for Semrush?", a: "Not for SEO work. Vayl has no keyword research, backlink data or Google rank tracking. It can replace Semrush's AI prompt tracking if you want more engines and drafted fixes." },
    { q: "Does Semrush track Perplexity and Copilot?", a: `Its brand reports include Perplexity. Its Prompt Tracking page does not list Perplexity or Copilot for your own prompts. We checked on ${CHECKED}.` },
    { q: "Does Vayl have single sign-on or SOC 2?", a: "You sign in with Google. Vayl does not offer SAML single sign-on, and it does not claim a SOC 2 report." },
  ],
  sources: [SRC.semrushPricing, SRC.semrushAi, SRC.semrushToolkit, SRC.semrushData, SRC.semrushTracking, SRC.semrushFeatures, SRC.semrushMeasure],
  related: [
    { label: "How to monitor ChatGPT, Gemini, Perplexity and Copilot", href: "/guides/monitor-chatgpt-gemini-perplexity-copilot" },
    { label: "AI visibility tracking prices for small teams", href: "/guides/ai-visibility-pricing" },
    { label: "Vayl pricing", href: "/pricing" },
    { label: "How Vayl drafts and ships changes", href: "/product/actions" },
  ],
  closing: "Put your own questions to six engines",
};
