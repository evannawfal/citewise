"use client";

import { useState } from "react";
import type { WorkflowStep } from "@/db/schema";

export type PaletteItem = { type: string; label: string; description: string; fields: { key: string; kind: "number" | "text" }[] };

const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");
let seq = 0;
const newId = () => `stp_new${Date.now().toString(36)}${seq++}`;

// The workflow editor: a palette of step types on the left, the chain of
// steps in the middle (top to bottom is run order), and the selected step's
// settings on the right. Saving posts the chain as JSON.
export function WorkflowEditor({ initial, palette }: { initial: WorkflowStep[]; palette: PaletteItem[] }) {
  const [steps, setSteps] = useState<WorkflowStep[]>(initial);
  const [sel, setSel] = useState<string | null>(initial[0]?.id ?? null);
  const byType = new Map(palette.map((p) => [p.type, p]));
  const current = steps.find((s) => s.id === sel) ?? null;
  const add = (type: string) => {
    const st = { id: newId(), type, config: {} };
    const at = current ? steps.indexOf(current) + 1 : steps.length;
    setSteps([...steps.slice(0, at), st, ...steps.slice(at)]);
    setSel(st.id);
  };
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    const next = [...steps];
    [next[i], next[j]] = [next[j], next[i]];
    setSteps(next);
  };
  const patch = (id: string, p: Partial<WorkflowStep>) => setSteps(steps.map((s) => (s.id === id ? { ...s, ...p } : s)));

  return (
    <div className="grid lg:grid-cols-[200px_minmax(0,1fr)_280px] gap-4 items-start">
      <input type="hidden" name="steps" value={JSON.stringify(steps)} />
      <div className="grid gap-1">
        <p className="text-[12px] text-ink-3 mb-1">Add a step</p>
        {palette.map((p) => (
          <button key={p.type} type="button" onClick={() => add(p.type)} title={p.description} className="text-left text-[13px] h-8 px-2 rounded-[7px] border border-line bg-card hover:bg-raised transition-colors duration-150 truncate">
            {p.label}
          </button>
        ))}
      </div>

      <ol className="grid gap-0 min-w-0" aria-label="Steps in run order">
        {steps.length === 0 && <li className="text-[13px] text-ink-2 border border-dashed border-line-strong rounded-[10px] p-6 text-center">Add steps from the left. They run top to bottom.</li>}
        {steps.map((s, i) => {
          const def = byType.get(s.type);
          return (
            <li key={s.id} className="grid justify-items-center">
              {i > 0 && <span className="w-px h-4 bg-line-strong" aria-hidden />}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setSel(s.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSel(s.id)}
                className={cx("w-full max-w-[440px] rounded-[10px] border bg-card px-3 py-2.5 cursor-pointer transition-[border-color,box-shadow] duration-150", s.id === sel ? "border-accent shadow-[0_0_0_3px_rgb(35_102_76/0.12)]" : "border-line hover:border-line-strong")}
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-ink-3 tnum w-5">{i + 1}</span>
                  <span className="text-[13px] font-medium truncate">{s.label || def?.label || s.type}</span>
                  <span className="ml-auto flex gap-1">
                    <button type="button" onClick={(e) => (e.stopPropagation(), move(i, -1))} disabled={i === 0} className="text-[11px] text-ink-3 hover:text-ink px-1 disabled:opacity-30" aria-label="Move up">
                      Up
                    </button>
                    <button type="button" onClick={(e) => (e.stopPropagation(), move(i, 1))} disabled={i === steps.length - 1} className="text-[11px] text-ink-3 hover:text-ink px-1 disabled:opacity-30" aria-label="Move down">
                      Down
                    </button>
                  </span>
                </div>
                {Object.keys(s.config).length > 0 && (
                  <p className="mt-1 pl-7 text-[12px] text-ink-3 truncate">
                    {Object.entries(s.config)
                      .map(([k, v]) => `${k}: ${String(v)}`)
                      .join(", ")}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="bg-card border border-line rounded-[12px] p-4 grid gap-3">
        {current ? (
          <>
            <p className="text-[13px] font-medium">{byType.get(current.type)?.label ?? current.type}</p>
            <p className="text-[12px] text-ink-3 leading-[17px]">{byType.get(current.type)?.description}</p>
            <label className="grid gap-1 text-[12px] text-ink-2">
              Label
              <input value={current.label ?? ""} onChange={(e) => patch(current.id, { label: e.target.value })} placeholder={byType.get(current.type)?.label} className="h-8 rounded-[8px] border border-line-strong px-2.5 text-[13px] text-ink" />
            </label>
            {byType.get(current.type)?.fields.map((f) => (
              <label key={f.key} className="grid gap-1 text-[12px] text-ink-2">
                {f.key.replace(/([A-Z])/g, " $1").toLowerCase()}
                {f.key === "prompt" || f.key === "message" ? (
                  <textarea rows={4} value={String(current.config[f.key] ?? "")} onChange={(e) => patch(current.id, { config: { ...current.config, [f.key]: e.target.value } })} className="rounded-[8px] border border-line-strong px-2.5 py-2 text-[13px] text-ink" />
                ) : (
                  <input
                    type={f.kind === "number" ? "number" : "text"}
                    value={current.config[f.key] == null ? "" : String(current.config[f.key])}
                    onChange={(e) => patch(current.id, { config: { ...current.config, [f.key]: f.kind === "number" ? (e.target.value === "" ? undefined : Number(e.target.value)) : e.target.value } })}
                    className="h-8 rounded-[8px] border border-line-strong px-2.5 text-[13px] text-ink"
                  />
                )}
              </label>
            ))}
            <button
              type="button"
              onClick={() => {
                const i = steps.indexOf(current);
                const next = steps.filter((x) => x.id !== current.id);
                setSteps(next);
                setSel(next[Math.max(0, i - 1)]?.id ?? null);
              }}
              className="justify-self-start text-[12px] text-neg hover:underline underline-offset-2"
            >
              Remove step
            </button>
          </>
        ) : (
          <p className="text-[12px] text-ink-3">Select a step to change its settings.</p>
        )}
      </div>
    </div>
  );
}
