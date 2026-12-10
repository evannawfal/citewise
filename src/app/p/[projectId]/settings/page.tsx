import Link from "next/link";
import { eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { PLATFORMS, platformConfigured } from "@/lib/platforms";
import { CADENCE_LABEL, CREDIT_COSTS, answersPerMonth, quote } from "@/lib/plans";
import { balance, recentCharges } from "@/lib/credits";
import { billingConfigured } from "@/lib/billing";
import { CADENCE_CHOICES, CREDIT_CHOICES, PROMPT_CAP_MAX, PROMPT_CAP_MIN, PROMPT_CAP_STEP } from "@/lib/plan-input";
import { projectSpend } from "@/lib/spend";
import { PageHeader, Panel, Field, inputClass, selectClass, textareaClass, fmtDate } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import * as A from "../actions";

export const metadata = { title: "Settings" };

export default async function Settings({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { project, session } = await requireProject(projectId);
  const db = await getDb();
  const [[brand], [ws], credits, ledger, spend] = await Promise.all([
    db.select().from(s.brands).where(eq(s.brands.projectId, projectId)),
    db.select().from(s.workspaces).where(eq(s.workspaces.id, session.workspaceId)),
    balance(session.workspaceId),
    recentCharges(session.workspaceId, 15),
    projectSpend(projectId),
  ]);
  const plan = ws.plan;
  const q = quote({ promptCap: plan.promptCap, cadence: plan.cadence, platformCount: 6, credits: plan.monthlyCredits, claude: plan.claudeAddon });
  const choosable = PLATFORMS.filter((p) => p.id !== "demo");

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Settings" sub={`${project.name}, ${project.domain}`} />
      <div className="grid xl:grid-cols-2 gap-4 items-start">
        <Panel title="Brand" meta={`Profile version ${brand.version}`}>
          <form action={A.updateBrandAction.bind(null, projectId)} className="grid gap-3">
            <Field label="Name">
              <input name="name" defaultValue={brand.name} className={inputClass} />
            </Field>
            <Field label="Other names and spellings" hint="Comma separated. Matching ignores case, spaces and hyphens.">
              <input name="aliases" defaultValue={brand.aliases.join(", ")} className={inputClass} />
            </Field>
            <Field label="Product names">
              <input name="products" defaultValue={brand.products.join(", ")} className={inputClass} />
            </Field>
            <Field label="Exclusion phrases" hint='A match in a sentence containing one of these is ignored, e.g. "the notion that".'>
              <input name="exclusions" defaultValue={brand.exclusions.join(", ")} className={inputClass} />
            </Field>
            <Field label="Not confused with" hint="Other products with your name, one per line as Name | domain.com. Answers about them do not count.">
              <textarea name="notConfusedWith" rows={2} defaultValue={brand.notConfusedWith.map((n) => `${n.name}${n.domain ? ` | ${n.domain}` : ""}`).join("\n")} className={textareaClass} />
            </Field>
            <Field label="Positioning">
              <textarea name="positioning" rows={2} defaultValue={brand.positioning ?? ""} className={textareaClass} />
            </Field>
            <Field label="Product category" hint="The generic category buyers search for, like invoicing software. Category questions are written from this alone.">
              <input name="category" defaultValue={brand.category ?? ""} placeholder="invoicing software" className={inputClass} />
            </Field>
            <Field label="Audience">
              <input name="audience" defaultValue={brand.audience ?? ""} className={inputClass} />
            </Field>
            <Field label="Voice" hint="How drafts should sound.">
              <input name="tone" defaultValue={brand.tone ?? ""} className={inputClass} />
            </Field>
            <Field label="Content rules">
              <textarea name="contentStyle" rows={2} defaultValue={brand.contentStyle ?? ""} className={textareaClass} />
            </Field>
            <Field label="Topics to leave out">
              <input name="excludedTopics" defaultValue={brand.excludedTopics.join(", ")} className={inputClass} />
            </Field>
            <div className="flex justify-end">
              <SubmitButton variant="primary" pendingText="Re-analyzing">
                Save brand
              </SubmitButton>
            </div>
          </form>
        </Panel>

        <div className="grid gap-4">
          <Panel title="Brand facts" meta="Checked against every answer">
            <form id="facts" action={A.saveFactsAction.bind(null, projectId)} className="grid gap-2">
              <textarea name="facts" rows={6} defaultValue={brand.facts.map((f) => `${f.label}: ${f.value}`).join("\n")} placeholder={"Starting price: $12 per month\nIntegrations: Stripe, QuickBooks, Xero"} className={textareaClass + " font-mono text-[12px]"} />
              <div className="flex justify-between items-center">
                <span className="text-[12px] text-ink-3">One per line, as Label: value. Drafts may state only these facts.</span>
                <SubmitButton>Save facts</SubmitButton>
              </div>
            </form>
          </Panel>

          <Panel title="Scanning">
            <form action={A.projectSettingsAction.bind(null, projectId)} className="grid gap-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Cadence">
                  <select name="cadence" defaultValue={project.cadence} className={selectClass}>
                    {Object.entries(CADENCE_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Repetitions per prompt" hint="Answers vary between calls; 3 gives a 2-of-3 reading. Applies to purchase, comparison and alternatives prompts; the rest run once.">
                  <select name="repetitions" defaultValue={String(project.repetitions)} className={selectClass}>
                    {[1, 2, 3].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="Market">
                <input name="market" defaultValue={project.market} className={inputClass} />
              </Field>
              <Field label="Research focus" hint="A product line or competitor; matching work ranks higher.">
                <input name="focus" defaultValue={project.focus ?? ""} className={inputClass} />
              </Field>
              <fieldset className="grid gap-1.5">
                <legend className="text-[12px] font-medium text-ink-2 mb-1">Engines</legend>
                {choosable.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 text-[13px]">
                    <input type="checkbox" name="platforms" value={p.id} defaultChecked={project.platforms.includes(p.id)} className="accent-[#1b1b18]" />
                    {p.label}
                    {!project.isDemo && !platformConfigured(p.id) && <span className="text-[12px] text-ink-3">not connected, skipped</span>}
                    {p.addon && <span className="text-[12px] text-ink-3">add-on</span>}
                  </label>
                ))}
              </fieldset>
              <div className="flex justify-end">
                <SubmitButton>Save</SubmitButton>
              </div>
            </form>
          </Panel>

          <Panel title="Plan and credits">
            <div id="billing" className="grid gap-3">
              <p className="text-[13px] text-ink-2">
                {plan.promptCap} prompts, {CADENCE_LABEL[plan.cadence].toLowerCase()}, about <span className="tnum text-ink">{answersPerMonth({ promptCap: plan.promptCap, cadence: plan.cadence, platformCount: 6 }).toLocaleString()}</span> answers a month,{" "}
                {plan.monthlyCredits.toLocaleString()} work credits. Estimated <span className="tnum text-ink">US${q.monthly}</span> per month.
                {ws.trialEndsAt && ` Trial ends ${fmtDate(ws.trialEndsAt)}.`}
              </p>
              {billingConfigured() ? (
                <p className="text-[13px] text-ink-2">
                  Plan changes are made and paid for on the{" "}
                  <Link href={`/p/${projectId}/billing`} className="underline underline-offset-2 text-ink">
                    Billing page
                  </Link>
                  .
                </p>
              ) : (
                <form action={A.planSettingsAction.bind(null, projectId)} className="grid grid-cols-2 gap-3">
                  <Field label="Prompt capacity">
                    <input name="promptCap" type="number" min={PROMPT_CAP_MIN} max={PROMPT_CAP_MAX} step={PROMPT_CAP_STEP} defaultValue={plan.promptCap} className={inputClass} />
                  </Field>
                  <Field label="Plan cadence">
                    <select name="cadence" defaultValue={plan.cadence} className={selectClass}>
                      {CADENCE_CHOICES.map((k) => (
                        <option key={k} value={k}>
                          {CADENCE_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Monthly credits">
                    <select name="credits" defaultValue={String(plan.monthlyCredits)} className={selectClass}>
                      {CREDIT_CHOICES.map((n) => (
                        <option key={n} value={n}>
                          {n.toLocaleString()}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <label className="flex items-center gap-2 text-[13px] self-end h-8">
                    <input type="checkbox" name="claude" defaultChecked={plan.claudeAddon} className="accent-[#1b1b18]" /> Claude add-on
                  </label>
                  <div className="col-span-2 flex justify-between items-center">
                    <span className="text-[12px] text-ink-3">Billing is not connected; this sets limits only. Owner only.</span>
                    <SubmitButton disabled={session.role !== "owner"}>Update plan</SubmitButton>
                  </div>
                </form>
              )}
              <div className="border-t border-line pt-3">
                <p className="text-[13px] flex justify-between">
                  <span>Balance</span> <span className="font-mono tnum">{credits.toLocaleString()} credits</span>
                </p>
                <p className="text-[12px] text-ink-3 mt-1">
                  Scans never use credits. Research again {CREDIT_COSTS.research_rerun}, researched article ~{CREDIT_COSTS.article_agent}, quick draft ~{CREDIT_COSTS.article_quick}, pull request {CREDIT_COSTS.make_pr}, pitch {CREDIT_COSTS.pitch_draft}, Ask {CREDIT_COSTS.ask_message + CREDIT_COSTS.ask_tool}. Charged only when the work is saved.
                </p>
                <ul className="mt-2 grid gap-1">
                  {ledger.map((l) => (
                    <li key={l.id} className="flex justify-between text-[12px]">
                      <span className="text-ink-2">{l.description}</span>
                      <span className={`font-mono tnum ${l.delta < 0 ? "text-ink-2" : "text-pos"}`}>
                        {l.delta > 0 ? "+" : ""}
                        {l.delta}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Panel>

          <Panel title="Provider spend" meta={`Last ${spend.days} days, estimated from logged tokens`}>
            {project.isDemo ? (
              <p className="text-[13px] text-ink-2">The sample workspace uses the demo engine and spends nothing on answers.</p>
            ) : null}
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
            <p className="text-[12px] text-ink-3 mt-2">Answer collection is the recurring cost: prompts × engines × repetitions per scan. Drafting is the largest one-off cost.</p>
          </Panel>

          <Panel title="Archive project">
            <form action={A.archiveProjectAction.bind(null, projectId)} className="flex items-center justify-between gap-3">
              <p className="text-[13px] text-ink-2">Stops scans and hides the project. Stored answers are kept.</p>
              <SubmitButton variant="danger" confirm={`Archive ${project.name}? Scheduled scans stop.`}>
                Archive {project.name}
              </SubmitButton>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
