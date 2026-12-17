import { ApiFigure, CoveredAnswer, DiffFigure, PlanTable, ProductView, QuestionList, Sample, SourceShare, TrendFigure } from "./figures";
import { Band, Cell, Cells, Closing, Faq, Opener, Say, SiteLink, TextLink } from "./frame";
import { PricePlans } from "./price-plans";
import { BRAND, SITE_URL } from "@/lib/brand";

const ENGINES = ["ChatGPT", "Gemini", "AI Overviews", "AI Mode", "Perplexity", "Copilot"];

export function HomePage() {
  return (
    <>
      <Band>
        <div className="grid gap-12 px-5 py-14 sm:px-10 sm:py-20 lg:grid-cols-[1.05fr_1fr] lg:items-center lg:gap-16">
          <div>
            <h1 className="max-w-[14ch] text-balance text-[42px] font-medium leading-[1.03] tracking-[-0.04em] sm:text-[60px]">{BRAND.headline}</h1>
            <p className="mt-6 max-w-[46ch] text-[18px] leading-[28px] text-ink-2">
              <span className="text-ink">Buyers ask ChatGPT and Google AI what to choose.</span> Vayl records the answers, finds the pages behind them, and drafts the changes that help you get named.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <SiteLink href="/request-access">Request access</SiteLink>
              <SiteLink href="/product/tracking" variant="secondary">
                See how it works
              </SiteLink>
            </div>
          </div>
          <CoveredAnswer />
        </div>
        <ul aria-label="Answer engines Vayl tracks" className="site-rule grid grid-cols-2 gap-px bg-line sm:grid-cols-3 lg:grid-cols-6">
          {ENGINES.map((e) => (
            <li key={e} className="flex h-16 items-center justify-center bg-page text-[16px] text-ink-2">
              {e}
            </li>
          ))}
        </ul>
      </Band>

      <Band>
        <div className="px-5 py-16 sm:px-10 sm:py-24">
          <h2 className="max-w-[26ch] text-balance text-[30px] font-medium leading-[1.12] tracking-[-0.03em] sm:text-[40px]">One place for the answers, their sources and the work that follows</h2>
          <div className="mt-10">
            <ProductView />
          </div>
        </div>
      </Band>

      <Band>
        <Opener label="Tracking" title="Ask what your buyers ask, every week" link={{ href: "/product/tracking", text: "How tracking works" }} />
        <div className="site-rule grid lg:grid-cols-[1fr_1.5fr]">
          <div className="px-5 pt-10 sm:px-10 lg:pb-10">
            <Say title="Know who gets recommended." size="lg">
              Vayl runs your questions on each engine and reads every answer for names, order, stance and links.
            </Say>
          </div>
          <div className="min-w-0 px-5 py-10 sm:px-10">
            <TrendFigure />
          </div>
        </div>
        <Cells cols={2}>
          <Cell>
            <QuestionList />
            <Sample />
          </Cell>
          <Cell className="flex flex-col justify-center">
            <p aria-hidden className="text-[88px] font-medium leading-none tracking-[-0.05em] sm:text-[120px]">
              14<span className="text-ink-3">/40</span>
            </p>
            <div className="mt-6">
              <Say title="Every rate shows its count.">35% from 40 answers and 35% from 4,000 are different facts. Vayl prints the fraction beside the percentage and links to the answers it came from.</Say>
            </div>
          </Cell>
        </Cells>
      </Band>

      <Band tone="raised">
        <Opener marked label="Research" title="Find the pages AI trusts more than yours" lead="Five agents read the sources the engines cite and compare them with your site." link={{ href: "/product/research", text: "What each agent looks for" }} />
        <div className="grid gap-10 px-5 pb-20 sm:px-10 lg:grid-cols-[1.4fr_1fr] lg:items-center">
          <div className="min-w-0">
            <SourceShare />
            <Sample />
          </div>
          <Say title="Other people's pages shape the answer.">Review sites, Reddit threads and competitor pages feed what engines say. Research lists the ones that matter for your questions and what to do about each.</Say>
        </div>
      </Band>

      <Band>
        <Opener label="Actions" title="Work through a ranked plan" link={{ href: "/product/actions", text: "What Vayl can draft" }} />
        <div className="px-5 pb-12 sm:px-10">
          <PlanTable />
          <Sample />
        </div>
        <Cells cols={2}>
          <Cell className="flex flex-col justify-center">
            <Say title="You approve what ships." size="lg">
              Pages go out as drafts or pull requests. Automatic publishing is off until you turn it on.
            </Say>
          </Cell>
          <Cell>
            <DiffFigure />
          </Cell>
        </Cells>
      </Band>

      <Band>
        <div className="grid lg:grid-cols-2">
          <div className="px-5 pt-20 sm:px-10 lg:py-28">
            <p className="font-mono text-[15px] text-ink-2">MCP and API</p>
            <h2 className="mt-3 max-w-[18ch] text-balance text-[34px] font-medium leading-[1.06] tracking-[-0.035em] sm:text-[46px]">Run it from Claude or ChatGPT</h2>
            <p className="mb-2 mt-4 max-w-[48ch] text-[18px] leading-[28px] text-ink-2">Connect Vayl as an MCP server and ask for your numbers, a brief or a draft in the chat you already use. The same operations are open over REST.</p>
            <TextLink href="/product/integrations#mcp">Connect an agent</TextLink>
          </div>
          <div className="flex min-w-0 flex-col justify-center border-dashed border-line-strong px-5 py-12 sm:px-10 lg:border-l">
            <ApiFigure base={SITE_URL} />
          </div>
        </div>
      </Band>

      <Band id="pricing">
        <Opener label="Pricing" title="Do it yourself, or have us do it" lead="Both plans track what AI engines say about you. The difference is who makes the changes." link={{ href: "/pricing", text: "Pricing questions" }} />
        <PricePlans />
      </Band>

      <Band>
        <Opener title="Before you ask for access" />
        <Faq
          items={[
            { q: "How does Vayl collect the answers?", a: "Vayl asks your questions on each engine, on the schedule you choose, and stores the whole answer. Each one keeps its date, engine, market and links, so you can open it and check." },
            { q: "Can you promise that AI will recommend us?", a: "No. Engines change their answers and nobody outside controls them. Vayl shows what is said now, which pages it rests on, and whether the answers moved after a change." },
            { q: "Will Vayl change our website?", a: "Only through the destinations you connect. GitHub changes arrive as pull requests and Webflow items as drafts. Automatic publishing is a setting you turn on yourself." },
            { q: "Which countries and languages work?", a: "You choose a market and language for each project, and most engines are asked from that market. Copilot has no country setting, and Gemini is not available for European markets." },
            { q: "Why is access by request?", a: "We are opening accounts a few at a time. Send your website and work email, and once approved you sign in with Google." },
          ]}
        />
      </Band>
      <Closing />
    </>
  );
}
