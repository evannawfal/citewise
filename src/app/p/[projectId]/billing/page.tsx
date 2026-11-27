import { eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { billingConfigured, planState } from "@/lib/billing";
import { creditSummary, usage } from "@/lib/credits";
import { projectSpend } from "@/lib/spend";
import { CADENCE_LABEL, CREDIT_COST_NOTES, TOPUP_PACKS, answersPerMonth, quote } from "@/lib/plans";
import { Field, Notice, PageHeader, Panel, Stat, Status, fmtDate, inputClass, selectClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { SmallChart } from "@/components/widgets";
import { Flash } from "@/components/flash";
import { planSettingsAction } from "../actions";
import { billingCheckout, billingPortal, billingTopup } from "../actions-workspace";

export const metadata = { title: "Billing and usage" };

const OP_LABEL: Record<string, string> = { chat: "Chat", research_rerun: "Research again", make_pr: "Pull requests", lead_verified_email: "Leads", email_draft: "Email drafts", social_reply: "Social replies", slideshow: "Slideshows" };

export default async function Billing({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const [[ws], st, cs, use, spend] = await Promise.all([db.select().from(s.workspaces).where(eq(s.workspaces.id, session.workspaceId)), planState(session.workspaceId), creditSummary(session.workspaceId), usage(session.workspaceId, 30), projectSpend(projectId)]);
  const plan = ws.plan;
  const q = quote({ promptCap: plan.promptCap, cadence: plan.cadence, platformCount: 6, credits: plan.monthlyCredits, claude: plan.claudeAddon });
  const owner = session.role === "owner";
  const live = billingConfigured();

  return (
    <>
      <Flash sp={sp} />
      <PageHeader
        title="Billing and usage"
        sub="Tracking is never charged against credits. Credits pay for work: research, drafts, pull requests, chat and leads. Plan credits reset each month; bought credits never expire."
        actions={
          live && ws.stripeCustomerId && owner ? (
            <form action={billingPortal.bind(null, projectId)}>
              <SubmitButton>Invoices and card</SubmitButton>
            </form>
          ) : undefined
        }
      />
      {st.status === "lapsed" && st.enforced && (
        <div className="mb-4">
          <Notice tone="error">{st.lapseCause === "trial_ended" ? "The free trial has ended." : st.lapseCause === "payment_failed" ? "The last payment failed." : "The plan has ended."} Data stays readable; scans, research and drafts are paused until a plan is active.</Notice>
        </div>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <Stat label="Credits to spend" value={cs.spendable.toLocaleString()} sub={<span className="font-mono text-[12px] text-ink-3">{cs.allowanceBalance.toLocaleString()} plan, {cs.purchasedBalance.toLocaleString()} bought</span>} />
        <Stat label="Used, last 30 days" value={use.total.toLocaleString()} sub={<span className="font-mono text-[12px] text-ink-3">{cs.lifetimeUsed.toLocaleString()} all time</span>} />
        <Stat label="Plan" value={<span className="text-[20px]">{st.status === "trialing" ? "Trial" : st.status === "active" ? "Active" : "Lapsed"}</span>} sub={<span className="text-[12px] text-ink-3">{st.status === "trialing" && st.trialEndsAt ? `ends ${fmtDate(st.trialEndsAt)}` : st.accessUntil ? `renews ${fmtDate(st.accessUntil)}` : ""}</span>} />
        <Stat label="Next credit reset" value={<span className="text-[20px]">{cs.resetsAt ? fmtDate(cs.resetsAt) : "n/a"}</span>} sub={<span className="font-mono text-[12px] text-ink-3">{cs.monthlyAllowance.toLocaleString()} credits</span>} />
      </div>

      <div className="mt-4 grid xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)] gap-4 items-start">
        <Panel title="Credits used per day" meta="Last 30 days">
          {use.total > 0 ? (
            <SmallChart chartType="bar" data={use.series.map((x) => ({ day: x.day.slice(5), credits: x.credits }))} xKey="day" series={["credits"]} height={200} />
          ) : (
            <p className="text-[13px] text-ink-2">No credits used in the last 30 days. Scans and tracking never use them.</p>
          )}
          <table className="data-table mt-3">
            <thead>
              <tr>
                <th>Work</th>
                <th className="num">Times</th>
                <th className="num">Credits</th>
              </tr>
            </thead>
            <tbody>
              {use.byOperation.map((o) => (
                <tr key={o.operation}>
                  <td>{OP_LABEL[o.operation] ?? o.operation.replace(/_/g, " ")}</td>
                  <td className="num">{o.count}</td>
                  <td className="num">{o.credits.toLocaleString()}</td>
                </tr>
              ))}
              {!use.byOperation.length && (
                <tr>
                  <td colSpan={3} className="text-ink-3">
                    Nothing charged in the last 30 days.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Panel>

        <div className="grid gap-4">
          <Panel title="Buy credits" meta="One-time, never expire">
            {live ? (
              <form action={billingTopup.bind(null, projectId)} className="grid gap-2">
                <div className="grid grid-cols-2 gap-2">
                  {TOPUP_PACKS.map((p, i) => (
                    <label key={p.credits} className="flex items-center gap-2 rounded-[6px] border border-line px-3 h-10 text-[13px] has-[:checked]:border-accent cursor-pointer">
                      <input type="radio" name="pack" value={p.credits} defaultChecked={i === 1} className="accent-[#1b1b18]" />
                      <span className="tnum">{p.credits.toLocaleString()}</span>
                      <span className="ml-auto text-ink-3 tnum">US${p.usd}</span>
                    </label>
                  ))}
                </div>
                <div className="flex justify-end">
                  <SubmitButton variant="primary">Continue to payment</SubmitButton>
                </div>
              </form>
            ) : (
              <p className="text-[13px] text-ink-2">Payments are not set up on this server (STRIPE_SECRET_KEY).</p>
            )}
          </Panel>
          <Panel title="What credits buy" pad={false}>
            <table className="data-table">
              <tbody>
                {CREDIT_COST_NOTES.map((c) => (
                  <tr key={c.action}>
                    <td>
                      {c.action}
                      <div className="text-[11px] text-ink-3">{c.description}</div>
                    </td>
                    <td className="num whitespace-nowrap">{c.credits}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
      </div>

      <div className="mt-4 grid xl:grid-cols-2 gap-4 items-start">
        <Panel title="Plan" meta={live ? "Changes go through Stripe Checkout" : "Billing not connected: sets limits only"}>
          <p className="text-[13px] text-ink-2 mb-3">
            {plan.promptCap} prompts, {CADENCE_LABEL[plan.cadence].toLowerCase()}, about <span className="tnum text-ink">{answersPerMonth({ promptCap: plan.promptCap, cadence: plan.cadence, platformCount: 6 }).toLocaleString()}</span> answers a month on six engines{plan.claudeAddon ? " plus Claude" : ""}, {plan.monthlyCredits.toLocaleString()} credits. US${q.monthly + q.claudeMonthly} a month.
          </p>
          <form action={live ? billingCheckout.bind(null, projectId) : planSettingsAction.bind(null, projectId)} className="grid grid-cols-2 gap-3">
            <Field label="Tracked prompts" hint="50 to 1,000">
              <input name="promptCap" type="number" min={50} max={1000} step={50} defaultValue={plan.promptCap} className={inputClass} />
            </Field>
            <Field label="Scans">
              <select name="cadence" defaultValue={plan.cadence} className={selectClass}>
                {(["weekly", "every_other_day", "daily"] as const).map((k) => (
                  <option key={k} value={k}>
                    {CADENCE_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Credits a month">
              <select name="credits" defaultValue={String(plan.monthlyCredits)} className={selectClass}>
                {[1000, 2000, 5000, 10000].map((n) => (
                  <option key={n} value={n}>
                    {n.toLocaleString()}
                  </option>
                ))}
              </select>
            </Field>
            <label className="flex items-center gap-2 text-[13px] self-end h-8">
              <input type="checkbox" name="claude" defaultChecked={plan.claudeAddon} className="accent-[#1b1b18]" /> Claude add-on
            </label>
            <div className="col-span-2 flex justify-between items-center gap-3">
              <span className="text-[12px] text-ink-3">{owner ? "History is kept when the plan changes." : "Only the owner can change the plan."}</span>
              <SubmitButton disabled={!owner}>{live ? (st.status === "active" ? "Change plan" : "Choose plan") : "Update limits"}</SubmitButton>
            </div>
          </form>
        </Panel>

        <Panel title="Provider spend" meta={`This project, last ${spend.days} days, from logged tokens`}>
          <ul className="grid gap-1.5">
            {spend.lines.map((l) => (
              <li key={l.label} className="flex justify-between text-[13px]">
                <span className="text-ink-2">
                  {l.label} <span className="text-ink-3 text-[12px]">{l.calls.toLocaleString()} calls</span>
                </span>
                <span className="font-mono tnum">US${l.usd.toFixed(2)}</span>
              </li>
            ))}
            <li className="flex justify-between text-[13px] border-t border-line pt-1.5 mt-1">
              <span>Total</span>
              <span className="font-mono tnum">US${spend.total.toFixed(2)}</span>
            </li>
          </ul>
          <p className="text-[12px] text-ink-3 mt-2">What this server pays model and data vendors. Answer collection is the recurring cost: prompts times engines times repetitions, every scan.</p>
        </Panel>
      </div>

      <div className="mt-4">
        <Panel title="Ledger" meta="Latest 25 entries" pad={false}>
          <table className="data-table">
            <tbody>
              {cs.recentCharges.map((r, i) => (
                <tr key={i}>
                  <td className="text-[12px] text-ink-3 tnum w-[170px]">{fmtDate(r.at, true)}</td>
                  <td>{r.description}</td>
                  <td>
                    <Status tone={r.bucket === "purchased" ? "blue" : "gray"}>{r.bucket === "purchased" ? "Bought" : "Plan"}</Status>
                  </td>
                  <td className={`num font-mono ${r.credits > 0 ? "text-pos" : ""}`}>
                    {r.credits > 0 ? "+" : ""}
                    {r.credits}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
    </>
  );
}
