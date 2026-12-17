import { Band, Closing, Faq, Opener, TextLink } from "@/components/site/frame";
import { PricePlans } from "@/components/site/price-plans";
import { num, VAYL } from "@/content/facts";
import { DEFAULT_PLAN } from "@/lib/plans";
import { platformInfo } from "@/lib/platforms";

export const metadata = {
  title: "AI visibility tracking price range for small teams",
  description: "Entry plans for AI visibility software run from about US$30 to US$99 a month. What six tools include at that price, and what makes the bill go up.",
  alternates: { canonical: "/guides/ai-visibility-pricing" },
};

// Read from each vendor's own page. Check them all again when changing the date.
const CHECKED = "December 16, 2026";
const PLANS = [
  { name: "OtterlyAI Lite", url: "https://otterly.ai/pricing", price: "€29", questions: "16", engines: "4 of 11", often: "Daily" },
  { name: "AI Peekaboo", url: "https://www.aipeekaboo.com/pricing", price: "From $30", questions: "You choose", engines: "You choose", often: "Monthly to daily" },
  { name: "Peec AI Starter", url: "https://peec.ai/pricing", price: "$95", questions: "50", engines: "3 of 10", often: "Daily" },
  { name: "Promptwatch Essential", url: "https://promptwatch.com/pricing", price: "$95", questions: "50", engines: "All it lists", often: "Daily" },
  { name: "Semrush AI Visibility Toolkit", url: "https://www.semrush.com/pricing/ai/", price: "$99 per domain, billed yearly", questions: "25", engines: "ChatGPT and AI Mode", often: "Daily" },
  { name: "Vayl", url: "/pricing", price: VAYL.price, questions: String(VAYL.questions), engines: String(VAYL.engines), often: "Weekly" },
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
          lead={`Expect about US$30 to US$99 a month for entry-level software. Around $30 covers a short list of questions, and 50 questions cost about US$95. Vayl starts at ${VAYL.price}, which includes an in-depth report and suggested changes.`}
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
          lead={`${VAYL.price} a month for tracking, a report and suggested changes, or ${VAYL.managedPrice} a month for us to do the work. Both are in Canadian dollars, before tax.`}
          link={{ href: "/pricing", text: "Vayl pricing" }}
        />
        <PricePlans />
        <div className="site-rule px-5 py-10 sm:px-10">
          <p className="max-w-[68ch] text-[16px] leading-[25px] text-ink-2">
            The engines are {DEFAULT_PLAN.platforms.map((p) => platformInfo(p).label).join(", ").replace(/, ([^,]*)$/, " and $1")}. Claude is an optional extra. {VAYL.questions} questions asked weekly is about {num(VAYL.weeklyAnswers)} answers a month. If you only need to watch a few questions, a $30 plan costs much less.
          </p>
        </div>
      </Band>

      <Band>
        <Opener title="Questions about price" />
        <Faq
          items={[
            { q: "What price range should small teams expect for AI visibility tracking?", a: `About US$30 to US$99 a month for entry-level software, from the pricing pages we read on ${CHECKED}. Vayl starts at ${VAYL.price} a month, with a report and suggested changes included.` },
            { q: "Does Vayl have a cheaper plan?", a: `No. Plans start at ${VAYL.price} a month before tax.` },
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
