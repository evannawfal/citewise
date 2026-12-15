import { Band, Cell, Cells, Closing, Opener, Say } from "@/components/site/frame";
import { ClaimFigure, DiffFigure, PlanTable, Sample } from "@/components/site/figures";

export const metadata = { title: "Actions", description: "A ranked plan of pages, edits, fixes, pitches and replies, drafted for you to approve.", alternates: { canonical: "/product/actions" } };

export default function Actions() {
  return (
    <>
      <Band>
        <Opener as="h1" title="Turn findings into finished work" lead="Each finding becomes an item in the plan. Pick one, have Vayl draft it, then approve, edit or dismiss it." />
        <div className="site-rule px-5 py-10 sm:px-10 sm:py-14">
          <PlanTable />
          <Sample />
        </div>
      </Band>
      <Band>
        <div className="grid lg:grid-cols-2">
          <Cell className="lg:py-20">
            <Say title="Articles that can back up what they say." size="lg">
              Vayl outlines, drafts and checks each page, then a second model reviews it. An unverified claim is flagged and stops automatic publishing.
            </Say>
          </Cell>
          <Cell className="border-t border-dashed border-line-strong lg:border-l lg:border-t-0 lg:py-20">
            <ClaimFigure />
          </Cell>
        </div>
        <div className="site-rule grid lg:grid-cols-2">
          <Cell className="lg:order-2 lg:border-l lg:border-dashed lg:border-line-strong lg:py-20">
            <Say title="Site fixes as pull requests." size="lg">
              Connect GitHub and review the diff like any other change. Vayl marks the action done after the merge.
            </Say>
          </Cell>
          <Cell className="lg:py-20">
            <DiffFigure />
          </Cell>
        </div>
      </Band>
      <Band>
        <Opener title="Reach the pages you do not own" />
        <Cells cols={3}>
          <Cell>
            <Say title="Outreach.">Find a contact, draft a pitch for the page that cites your rivals, and send it from your own Gmail.</Say>
          </Cell>
          <Cell>
            <Say title="Replies.">Draft an answer for a live Reddit or Hacker News thread. You post it from your account.</Say>
          </Cell>
          <Cell>
            <Say title="Workflows.">Chain a scan, research, drafts and an approval step, and run them on a schedule.</Say>
          </Cell>
        </Cells>
      </Band>
      <Band tone="raised">
        <div className="px-5 py-20 sm:px-10 sm:py-28">
          <h2 className="max-w-[24ch] text-balance text-[34px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[46px]">After a change goes live, compare the answers before and after</h2>
          <p className="mt-5 max-w-[56ch] text-[18px] leading-[28px] text-ink-2">The same questions are asked again on the next scans. You see whether your name appears more often, and the counts behind it.</p>
        </div>
      </Band>
      <Closing title="Get your first plan" />
    </>
  );
}
