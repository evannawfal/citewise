import { Band, Cell, Cells, Closing, Opener, Say } from "@/components/site/frame";
import { CoveredAnswer, QuestionList, Sample, TrendFigure } from "@/components/site/figures";

export const metadata = { title: "Tracking", description: "Run your buyers' questions on six AI engines and see who is named, in what order, and which pages are cited.", alternates: { canonical: "/product/tracking" } };

export default function Tracking() {
  return (
    <>
      <Band>
        <Opener as="h1" title="Know what AI answers when buyers ask about your market" lead="Vayl asks your questions on six engines and keeps every answer, so you can see who is named and read why." />
        <div className="site-rule px-5 py-10 sm:px-10 sm:py-14">
          <TrendFigure />
        </div>
      </Band>
      <Band>
        <div className="grid lg:grid-cols-[1fr_1.2fr]">
          <Cell className="lg:py-20">
            <Say title="Start from your website." size="lg">
              Enter a domain and Vayl suggests questions, competitors and facts about you. Edit the list before anything runs.
            </Say>
            <p className="mt-6 text-[16px] leading-[25px] text-ink-2">Later suggestions come from Search Console queries, People Also Ask and threads where people ask for a recommendation.</p>
          </Cell>
          <Cell className="border-t border-dashed border-line-strong lg:border-l lg:border-t-0 lg:py-20">
            <QuestionList />
            <Sample />
          </Cell>
        </div>
      </Band>
      <Band tone="raised">
        <div className="grid gap-10 px-5 py-16 sm:px-10 sm:py-24 lg:grid-cols-[1.2fr_1fr] lg:items-center lg:gap-16">
          <CoveredAnswer />
          <Say title="Read the answer itself." size="lg">
            Your name is marked in the text. Beside it are your position, whether the engine recommends you, and the pages it linked to.
          </Say>
        </div>
      </Band>
      <Band>
        <Opener title="Catch wrong facts early" lead="List what is true about your company, such as prices and plans. The accuracy check compares each answer with that list and shows the sentence that disagrees." />
        <Cells cols={3}>
          <Cell>
            <Say title="Compare rivals.">See which questions a competitor wins and the sources that put them there.</Say>
          </Cell>
          <Cell>
            <Say title="Separate the engines.">A drop in Gemini alone is a different job from a drop everywhere.</Say>
          </Cell>
          <Cell>
            <Say title="Check the sample size.">Percentages carry their count, so four answers never look like four hundred.</Say>
          </Cell>
        </Cells>
      </Band>
      <Closing title="See your own answers" />
    </>
  );
}
