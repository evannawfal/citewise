import { Band, Closing, Faq, Opener } from "@/components/site/frame";
import { PriceCalculator } from "@/components/site/price-calculator";
import { CREDIT_COST_NOTES, TOPUP_PACKS } from "@/lib/plans";

export const metadata = { title: "Pricing", description: "Vayl is priced by the number of AI answers you track and the credits you want for drafts and research.", alternates: { canonical: "/pricing" } };

export default function Pricing() {
  return (
    <>
      <Band>
        <Opener as="h1" title="One plan, sized to what you track" lead="Every plan has the whole product and all six engines. The price moves with how many answers you collect and how much work you want drafted." />
        <PriceCalculator />
      </Band>
      <Band>
        <Opener title="What credits buy" lead="Tracking never uses credits. They pay for work you ask for, and plan credits reset each month." />
        <div className="site-rule grid lg:grid-cols-[2fr_1fr]">
          <table className="w-full text-left text-[16px] leading-[23px]">
            <thead className="sr-only">
              <tr>
                <th>Work</th>
                <th>Credits</th>
              </tr>
            </thead>
            <tbody>
              {CREDIT_COST_NOTES.map((c) => (
                <tr key={c.action} className="border-b border-line last:border-b-0">
                  <td className="py-4 pl-5 pr-4 sm:pl-10">
                    {c.action}
                    <span className="block text-[14px] leading-[20px] text-ink-3">{c.description}</span>
                  </td>
                  <td className="whitespace-nowrap py-4 pr-5 text-right align-top font-mono text-[15px] sm:pr-10">{c.credits}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-dashed border-line-strong px-5 py-10 sm:px-10 lg:border-l lg:border-t-0">
            <h3 className="text-[20px] font-medium tracking-[-0.02em]">Credit packs</h3>
            <p className="mt-2 text-[16px] leading-[24px] text-ink-2">Buy extra credits once for a busy month. They do not expire.</p>
            <dl className="mt-6">
              {TOPUP_PACKS.map((p) => (
                <div key={p.credits} className="flex h-11 items-center justify-between border-b border-line text-[16px]">
                  <dt>{p.credits.toLocaleString("en-US")} credits</dt>
                  <dd className="font-mono text-[15px]">US${p.usd}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </Band>
      <Band>
        <Opener title="Billing questions" />
        <Faq
          items={[
            { q: "What counts as an answer?", a: "One question asked on one engine, once. 50 questions on six engines is 300 answers per scan." },
            { q: "Is the question limit for each project?", a: "No. It is the total for your workspace. 50 questions can cover one project, or be split between several." },
            { q: "What happens when the trial ends?", a: "Your data stays readable. Scans, research and drafts pause until you choose a plan." },
            { q: "Are failed drafts charged?", a: "No. Articles and pull requests are charged only when the draft is saved or the pull request opens." },
            { q: "Can I change the plan later?", a: "Yes, under Billing in the app. The workspace owner handles payment, invoices and the card." },
          ]}
        />
      </Band>
      <Closing />
    </>
  );
}
