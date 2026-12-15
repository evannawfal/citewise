"use client";

import { useState } from "react";
import { SiteLink } from "./frame";
import { CADENCE_CHOICES, CREDIT_CHOICES, PROMPT_CAP_MAX, PROMPT_CAP_MIN, PROMPT_CAP_STEP } from "@/lib/plan-input";
import { CADENCE_LABEL, DEFAULT_PLAN, quote } from "@/lib/plans";

const ENGINES = DEFAULT_PLAN.platforms.length;
const num = (n: number) => n.toLocaleString("en-US");

function Choice<T extends string | number>({ legend, name, options, value, onChange }: { legend: string; name: string; options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="text-[16px] font-medium">{legend}</legend>
      <div className="mt-3 flex border border-line-strong">
        {options.map((o) => (
          <label
            key={o.value}
            className="relative flex h-11 flex-1 cursor-pointer items-center justify-center whitespace-nowrap border-r border-line px-2 text-[14px] text-ink-2 transition-colors duration-150 last:border-r-0 hover:text-ink has-[:checked]:bg-accent has-[:checked]:text-on-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-mark-strong sm:text-[15px]"
          >
            <input type="radio" name={name} className="sr-only" checked={o.value === value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// Uses the quote the app charges from, so the site cannot drift from it.
export function PriceCalculator() {
  const [prompts, setPrompts] = useState(DEFAULT_PLAN.promptCap);
  const [cadence, setCadence] = useState<(typeof CADENCE_CHOICES)[number]>("weekly");
  const [credits, setCredits] = useState<number>(DEFAULT_PLAN.monthlyCredits);
  const [claude, setClaude] = useState(false);
  const q = quote({ promptCap: prompts, cadence, platformCount: ENGINES, credits, claude });
  return (
    <div className="site-rule grid lg:grid-cols-[1.5fr_1fr]">
      <div className="grid min-w-0 gap-9 px-5 py-10 sm:px-10">
        <div>
          <div className="flex items-baseline justify-between gap-4">
            <label htmlFor="price-prompts" className="text-[16px] font-medium">
              Tracked questions
            </label>
            <output htmlFor="price-prompts" className="font-mono text-[16px] tabular-nums">
              {num(prompts)}
            </output>
          </div>
          <input id="price-prompts" type="range" min={PROMPT_CAP_MIN} max={PROMPT_CAP_MAX} step={PROMPT_CAP_STEP} value={prompts} onChange={(e) => setPrompts(Number(e.target.value))} className="mt-2 h-11 w-full cursor-pointer accent-mark" />
        </div>
        <Choice legend="How often to ask them" name="price-cadence" options={CADENCE_CHOICES.map((c) => ({ value: c, label: CADENCE_LABEL[c] }))} value={cadence} onChange={setCadence} />
        <Choice legend="Monthly credits for drafts, research and chat" name="price-credits" options={CREDIT_CHOICES.map((c) => ({ value: c as number, label: num(c) }))} value={credits} onChange={setCredits} />
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[16px]">
          <input type="checkbox" checked={claude} onChange={(e) => setClaude(e.target.checked)} className="size-5 accent-mark" />
          Also track Claude
          {claude && <span className="ml-auto font-mono text-[14px] text-ink-2">US${q.claudeMonthly} of the total</span>}
        </label>
      </div>
      <div className="flex flex-col justify-between gap-10 border-t border-dashed border-line-strong px-5 py-10 sm:px-10 lg:border-l lg:border-t-0">
        <div aria-live="polite">
          <p className="text-[60px] font-medium leading-none tracking-[-0.045em] tabular-nums sm:text-[72px]">US${num(q.monthly)}</p>
          <p className="mt-3 text-[16px] text-ink-2">a month, before tax</p>
          <p className="mt-6 max-w-[34ch] text-[16px] leading-[25px] text-ink-2">
            About <span className="font-mono text-ink">{num(q.answers)}</span> answers a month across {ENGINES} engines{claude ? ", plus Claude" : ""}.
          </p>
        </div>
        <div>
          <SiteLink href="/request-access">Request access</SiteLink>
          <p className="mt-3 text-[14px] text-ink-3">New workspaces start with a 14-day trial</p>
        </div>
      </div>
    </div>
  );
}
