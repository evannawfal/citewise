import { Band, Closing, Opener, Say } from "@/components/site/frame";
import { DiffFigure, Sample, SourceShare } from "@/components/site/figures";

export const metadata = { title: "Research", description: "Five agents read the pages AI engines cite and compare them with your site.", alternates: { canonical: "/product/research" } };

const AGENTS = [
  { name: "New pages", looks: "Questions where rivals are named and you have no page that answers", gives: "A page to write, with the questions it targets" },
  { name: "Page edits", looks: "Claims missing from your pages, unclear positioning, facts engines get wrong", gives: "The page and the change to make" },
  { name: "Technical", looks: "Blocked crawlers and other reasons an engine cannot read a page", gives: "A pass or a fix for every check" },
  { name: "Outreach", looks: "Roundups, review sites and lists the engines cite that leave you out", gives: "The page to get onto and why it matters" },
  { name: "Community", looks: "Reddit, forum and Q&A threads behind the answers", gives: "Which threads are still open for a reply" },
];

export default function Research() {
  return (
    <>
      <Band>
        <Opener as="h1" title="Trace every answer back to its sources" lead="Vayl reads the pages the engines cite, reads yours, and lists the differences worth acting on." />
        <div className="site-rule grid gap-10 px-5 py-10 sm:px-10 sm:py-14 lg:grid-cols-[1.5fr_1fr] lg:items-center">
          <div className="min-w-0">
            <SourceShare />
            <Sample />
          </div>
          <Say title="See who supplies the answer.">Sources are grouped by type, with the exact pages each engine linked to.</Say>
        </div>
      </Band>
      <Band>
        <Opener title="Five agents, one ranked list" />
        <div className="site-rule">
          {AGENTS.map((a) => (
            <div key={a.name} className="grid gap-x-8 gap-y-2 border-b border-line px-5 py-7 last:border-b-0 sm:px-10 lg:grid-cols-[200px_1.2fr_1fr]">
              <h3 className="text-[22px] font-medium leading-[28px] tracking-[-0.02em]">{a.name}</h3>
              <p className="text-[17px] leading-[26px] text-ink-2">{a.looks}</p>
              <p className="text-[17px] leading-[26px]">{a.gives}</p>
            </div>
          ))}
        </div>
      </Band>
      <Band tone="raised">
        <div className="grid gap-10 px-5 py-16 sm:px-10 sm:py-24 lg:grid-cols-[1fr_1.2fr] lg:items-center lg:gap-16">
          <Say title="Check that engines can read you at all." size="lg">
            One line in robots.txt can hide your pricing from ChatGPT search. The technical agent checks the rules for each AI crawler.
          </Say>
          <div className="min-w-0">
            <DiffFigure />
            <Sample />
          </div>
        </div>
      </Band>
      <Closing title="Find the pages behind your answers" />
    </>
  );
}
