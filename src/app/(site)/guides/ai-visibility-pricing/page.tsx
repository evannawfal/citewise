import type { Cadence } from "@/db/schema";
import { Band, Closing, Faq, Opener, TextLink } from "@/components/site/frame";
import { CADENCE_CHOICES, PROMPT_CAP_MIN } from "@/lib/plan-input";
import { CADENCE_LABEL, DEFAULT_PLAN, quote } from "@/lib/plans";
import { platformInfo } from "@/lib/platforms";

export const metadata = {
  title: "AI visibility tracking price range for small teams",
  description: "Entry plans for AI visibility tracking run from about US$30 to US$131 a month. What six tools include at that price, and what makes the bill go up.",
  alternates: { canonical: "/guides/ai-visibility-pricing" },
};

const num = (n: number) => n.toLocaleString("en-US");
const ENGINES = DEFAULT_PLAN.platforms.length;
// Vayl's own figures come from the quote the app charges from
const price = (cadence: Cadence, claude = false) => quote({ promptCap: PROMPT_CAP_MIN, cadence, platformCount: ENGINES, credits: DEFAULT_PLAN.monthlyCredits, claude });
const entry = price("weekly");

// Read from each vendor's own page. Check them all again when changing the date.
const CHECKED = "December 16, 2026";
const PLANS = [
  { name: "OtterlyAI Lite", url: "https://otterly.ai/pricing", price: "€29", questions: "16", engines: "4 of 11", often: "Daily" },
  { name: "AI Peekaboo", url: "https://www.aipeekaboo.com/pricing", price: "From $30", questions: "You choose", engines: "You choose", often: "Monthly to daily" },
  { name: "Peec AI Starter", url: "https://peec.ai/pricing", price: "$95", questions: "50", engines: "3 of 10", often: "Daily" },
  { name: "Promptwatch Essential", url: "https://promptwatch.com/pricing", price: "$95", questions: "50", engines: "All it lists", often: "Daily" },
  { name: "Semrush AI Visibility Toolkit", url: "https://www.semrush.com/pricing/ai/", price: "$99 per domain, billed yearly", questions: "25", engines: "ChatGPT and AI Mode", often: "Daily" },
  { name: "Vayl", url: "/pricing", price: `US$${entry.monthly}`, questions: String(PROMPT_CAP_MIN), engines: String(ENGINES), often: "Weekly" },
];

const H3 = "text-[20px] font-medium leading-[26px] tracking-[-0.02em]";
const BODY = "mt-2 text-[16px] leading-[25px] text-ink-2";
const TH = "py-3 pr-6 font-mono text-[13px] font-normal text-ink-3";
const TD = "py-4 pr-6 align-top";

export default function AiVisibilityPricing() {
  return (
    <>
      <Band>
        <Opener
          as="h1"
          title="AI visibility tracking price range for small teams"
          lead={`Expect about US$30 to US$${entry.monthly} a month for an entry plan. Around $30 covers a short list of questions. The plans below that track 50 questions cost US$95 to US$${entry.monthly}.`}
        />
        <p id="price-note" className="site-rule max-w-[80ch] px-5 pt-8 text-[14px] leading-[21px] text-ink-3 sm:px-10">
          Lowest listed plan for each tool, read from its own pricing page on {CHECKED}. Prices are a month and tax can be extra. Vendors can show another currency in your region.
        </p>
        <div className="overflow-x-auto px-5 pb-8 pt-3 sm:px-10">
          <table aria-describedby="price-note" className="w-full min-w-[760px] text-left text-[16px] leading-[23px]">
            <caption className="sr-only">Entry plans for AI visibility tracking</caption>
            <thead>
              <tr className="border-b border-line-strong">
                {["Plan", "Price", "Questions", "Engines", "How often"].map((h) => (
                  <th key={h} scope="col" className={TH}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PLANS.map((p) => (
                <tr key={p.name} className="border-b border-line last:border-b-0">
                  <th scope="row" className={`${TD} font-medium`}>
                    <a href={p.url} className="underline decoration-line-strong underline-offset-[5px] hover:decoration-mark-strong">
                      {p.name}
                    </a>
                  </th>
                  <td className={TD}>{p.price}</td>
                  <td className={TD}>{p.questions}</td>
                  <td className={TD}>{p.engines}</td>
                  <td className={TD}>{p.often}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Band>

      <Band>
        <Opener title="What makes the price go up" lead="Plans are described in questions, but what you get is answers. Multiply questions by engines by checks a month to compare two plans." />
        <div className="site-rule grid gap-x-16 gap-y-10 px-5 py-10 sm:px-10 sm:py-14 lg:grid-cols-2">
          <div>
            <h3 className={H3}>Questions</h3>
            <p className={BODY}>Sixteen questions can cover one product in one market. Comparing several products or buyer types takes more.</p>
          </div>
          <div>
            <h3 className={H3}>Engines</h3>
            <p className={BODY}>Check which engines the price includes and whether you can change them. Some plans let you pick three or four and charge for the next one.</p>
          </div>
          <div>
            <h3 className={H3}>How often the questions are asked</h3>
            <p className={BODY}>Asking daily collects seven times as many answers as asking weekly. Weekly shows a trend over a quarter. Daily helps when you are changing pages and want to see the effect sooner.</p>
          </div>
          <div>
            <h3 className={H3}>Markets and languages</h3>
            <p className={BODY}>Engines can answer differently by country. The same questions in a second market are a second set of answers, so count your markets before you compare plans.</p>
          </div>
        </div>
      </Band>

      <Band>
        <Opener
          title="What Vayl costs"
          lead={`The smallest plan is US$${entry.monthly} a month before tax. It asks ${PROMPT_CAP_MIN} questions on ${ENGINES} engines every week, about ${num(entry.answers)} answers a month, and includes ${num(DEFAULT_PLAN.monthlyCredits)} credits for drafts and research.`}
          link={{ href: "/pricing", text: "Price your own plan" }}
        />
        <div className="site-rule overflow-x-auto px-5 py-8 sm:px-10">
          <table className="w-full min-w-[560px] text-left text-[16px] leading-[23px]">
            <caption className="sr-only">Vayl prices for {PROMPT_CAP_MIN} questions by how often they are asked</caption>
            <thead>
              <tr className="border-b border-line-strong">
                {[`${PROMPT_CAP_MIN} questions, asked`, "Answers a month", "Price a month", "With Claude"].map((h) => (
                  <th key={h} scope="col" className={TH}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {CADENCE_CHOICES.map((c) => (
                <tr key={c} className="border-b border-line last:border-b-0">
                  <th scope="row" className={`${TD} font-medium`}>
                    {CADENCE_LABEL[c]}
                  </th>
                  <td className={`${TD} tabular-nums`}>about {num(price(c).answers)}</td>
                  <td className={`${TD} tabular-nums`}>US${price(c).monthly}</td>
                  <td className={`${TD} tabular-nums`}>US${price(c, true).monthly}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="site-rule px-5 py-10 sm:px-10">
          <p className="max-w-[68ch] text-[16px] leading-[25px] text-ink-2">
            The engines are {DEFAULT_PLAN.platforms.map((p) => platformInfo(p).label).join(", ").replace(/, ([^,]*)$/, " and $1")}. Claude is an add-on, and its answers come on top of the count shown. If you only need to watch a few questions, a $30 plan costs much less. Vayl&apos;s price also covers finding the pages behind the answers and drafting changes to your site.
          </p>
        </div>
      </Band>

      <Band>
        <Opener title="Questions about price" />
        <Faq
          items={[
            { q: "What price range should small teams expect for AI visibility tracking?", a: `About US$30 to US$${entry.monthly} a month for an entry plan, from the pricing pages we read on ${CHECKED}. The plans in the table that track 50 questions cost US$95 to US$${entry.monthly}.` },
            { q: "Does Vayl have a cheaper plan?", a: `No. The smallest plan is ${PROMPT_CAP_MIN} questions a week with ${num(DEFAULT_PLAN.monthlyCredits)} credits, at US$${entry.monthly} a month before tax.` },
            { q: "Can I try Vayl before paying?", a: "Yes. New workspaces start with a 14-day trial. Accounts open by request, and approved users sign in with Google." },
            { q: "Will Vayl change my website by itself?", a: "Automatic publishing is off until you turn it on. GitHub changes arrive as pull requests and Webflow items as drafts." },
          ]}
        />
        <div className="site-rule px-5 py-4 sm:px-10">
          <TextLink href="/product/tracking">How tracking works</TextLink>
        </div>
      </Band>
      <Closing title="See your own answers" />
    </>
  );
}
