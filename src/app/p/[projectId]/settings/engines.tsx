"use client";

import { useState } from "react";
import type { Cadence } from "@/db/schema";

export type EngineRow = {
  id: string;
  label: string;
  addon: boolean;
  on: boolean;
  connected: boolean;
  requires: string;
  // "" follows the server default
  chosen: string;
  defaultModel: string;
  models: { id: string; label: string; note: string; usd: { scheduled: number; manual: number } | null; available: boolean }[];
};

const usd = (n: number) => `US$${n < 0.1 ? n.toFixed(4).replace(/0{1,2}$/, "") : n.toFixed(2)}`;

// Which engines a scan asks, on which model, with the cost updating as they
// change. Submits with the surrounding form.
export function EngineSettings({
  engines,
  cadence: cadence0,
  repetitions: repetitions0,
  cadences,
  scansPerMonth,
  prompts,
  field,
}: {
  engines: EngineRow[];
  cadence: Cadence;
  repetitions: number;
  cadences: [Cadence, string][];
  scansPerMonth: Record<Cadence, number>;
  // Prompts that are repeated, and prompts that always run once
  prompts: { repeated: number; once: number };
  field: string;
}) {
  const [on, setOn] = useState(() => new Set(engines.filter((e) => e.on).map((e) => e.id)));
  const [chosen, setChosen] = useState<Record<string, string>>(() => Object.fromEntries(engines.map((e) => [e.id, e.chosen])));
  const [cadence, setCadence] = useState(cadence0);
  const [repetitions, setRepetitions] = useState(repetitions0);

  const perEngine = prompts.repeated * repetitions + prompts.once;
  const scans = scansPerMonth[cadence];
  const lane = scans ? "scheduled" : "manual";
  const modelOf = (e: EngineRow) => {
    const id = chosen[e.id] || e.defaultModel;
    return e.models.find((m) => m.id === id);
  };
  const scanned = engines.filter((e) => on.has(e.id) && e.connected);
  const unpriced = scanned.filter((e) => !modelOf(e)?.usd);
  const perScan = scanned.reduce((t, e) => t + (modelOf(e)?.usd?.[lane] ?? 0) * perEngine, 0);

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1.5 content-start">
          <span className="text-[12px] font-medium text-ink-2">Cadence</span>
          <select name="cadence" value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)} className={field}>
            {cadences.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 content-start">
          <span className="text-[12px] font-medium text-ink-2">Repetitions per prompt</span>
          <select name="repetitions" value={repetitions} onChange={(e) => setRepetitions(Number(e.target.value))} className={field}>
            {[1, 2, 3].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
          <span className="text-[12px] text-ink-3">For purchase, comparison and alternatives prompts; the rest run once. Adding prompts steadies the results more than repeating them.</span>
        </label>
      </div>

      <fieldset>
        <legend className="text-[12px] font-medium text-ink-2">Engines</legend>
        <p className="text-[12px] text-ink-3 mt-0.5">Prompts go only to the engines ticked here. Overall rates cover the engines you scan, so changing the set or a model can move them.</p>
        <ul className="mt-2 border border-line rounded-[3px] divide-y divide-line">
          {engines.map((e) => {
            const m = modelOf(e);
            const active = on.has(e.id);
            return (
              <li key={e.id} className="px-3 py-2 grid sm:grid-cols-[1fr_220px] gap-x-3 gap-y-1.5 items-center">
                <label className="flex items-start gap-2 text-[13px] min-w-0">
                  <input
                    type="checkbox"
                    name="platforms"
                    value={e.id}
                    checked={active}
                    onChange={(ev) => {
                      const next = new Set(on);
                      if (ev.target.checked) next.add(e.id);
                      else next.delete(e.id);
                      setOn(next);
                    }}
                    className="accent-mark mt-[3px]"
                  />
                  <span className={`min-w-0 ${active ? "" : "text-ink-3"}`}>
                    {e.label}
                    {e.addon && <span className="text-[12px] text-ink-3"> add-on</span>}
                    <span className="block text-[12px] text-ink-3">
                      {!e.connected ? `Not connected, skipped. Needs ${e.requires}` : m?.usd ? `About ${usd(m.usd[lane])} an answer. ${m.note}` : (m?.note ?? "")}
                    </span>
                  </span>
                </label>
                {e.models.length > 1 ? (
                  <select name={`model:${e.id}`} aria-label={`${e.label} model`} value={chosen[e.id]} onChange={(ev) => setChosen({ ...chosen, [e.id]: ev.target.value })} className={field}>
                    <option value="">Default: {e.models.find((x) => x.id === e.defaultModel)?.label ?? e.defaultModel}</option>
                    {e.models.map((x) => (
                      <option key={x.id} value={x.id} disabled={!x.available}>
                        {x.label}
                        {x.available ? "" : " (not connected)"}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[12px] text-ink-3 sm:px-2.5">{e.models[0]?.label}</span>
                )}
              </li>
            );
          })}
        </ul>
        <p aria-live="polite" className="mt-2 text-[13px] text-ink-2">
          {!on.size ? (
            <span className="text-neg">Tick at least one engine.</span>
          ) : !scanned.length ? (
            "None of the ticked engines is connected, so scans cannot run yet."
          ) : (
            <>
              <span className="tnum text-ink">{(perEngine * scanned.length).toLocaleString("en-US")}</span> answers a scan, about <span className="tnum text-ink">{usd(perScan)}</span>
              {scans > 0 && (
                <>
                  {" "}
                  or <span className="tnum text-ink">{usd(perScan * scans)}</span> a month
                </>
              )}
              {unpriced.length > 0 && `, plus ${unpriced.map((e) => e.label).join(" and ")}, whose price is not known here`}.
            </>
          )}
        </p>
        <p className="text-[12px] text-ink-3">Estimated from list prices, without labelling. Real costs are under Provider spend.</p>
      </fieldset>
    </>
  );
}
