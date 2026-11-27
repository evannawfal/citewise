"use client";

import { useMemo, useState } from "react";

type OpInfo = { name: string; method: string; path: string; description: string; write: boolean; cost?: string; example: Record<string, unknown> };

// Pick an operation, edit its JSON input, run it as yourself, and copy the
// equivalent curl for your own code.
export function Playground({ ops, projectId, apiBase }: { ops: OpInfo[]; projectId: string; apiBase: string }) {
  const [name, setName] = useState(ops.find((o) => o.name === "get_analytics_overview")?.name ?? ops[0].name);
  const op = ops.find((o) => o.name === name)!;
  const [input, setInput] = useState(JSON.stringify(op.example, null, 2));
  const [out, setOut] = useState<{ status: number; ms: number; body: unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const shown = useMemo(() => ops.filter((o) => !q || o.name.includes(q.toLowerCase()) || o.path.includes(q.toLowerCase())), [ops, q]);
  const curl = useMemo(() => {
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(input);
    } catch {
      /* shown as typed */
    }
    let path = op.path;
    for (const [k, v] of Object.entries(body)) if (path.includes(`{${k}}`)) path = path.replace(`{${k}}`, encodeURIComponent(String(v)));
    const rest = Object.fromEntries(Object.entries(body).filter(([k]) => !op.path.includes(`{${k}}`)));
    const qs = op.method === "GET" && Object.keys(rest).length ? `?${new URLSearchParams(rest as Record<string, string>)}` : "";
    return [`curl -X ${op.method} "${apiBase}${path}${qs}"`, `  -H "Authorization: Bearer $CITEWISE_KEY"`, `  -H "X-Citewise-Project: ${projectId}"`, ...(op.method !== "GET" && Object.keys(rest).length ? [`  -H "Content-Type: application/json"`, `  -d '${JSON.stringify(rest)}'`] : [])].join(" \\\n");
  }, [input, op, apiBase, projectId]);

  return (
    <div className="grid lg:grid-cols-[260px_minmax(0,1fr)] gap-4">
      <div className="grid gap-2 content-start">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter operations" className="h-8 rounded-[6px] border border-line-strong px-2.5 text-[13px]" />
        <ul className="max-h-[480px] overflow-y-auto grid gap-px">
          {shown.map((o) => (
            <li key={o.name}>
              <button
                type="button"
                onClick={() => {
                  setName(o.name);
                  setInput(JSON.stringify(o.example, null, 2));
                  setOut(null);
                }}
                className={`w-full text-left px-2 py-1 rounded-[4px] text-[12px] font-mono truncate ${o.name === name ? "bg-raised text-ink" : "text-ink-2 hover:bg-raised"}`}
              >
                <span className="text-ink-3">{o.method.padEnd(6, " ")}</span> {o.name}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-3 min-w-0">
        <div>
          <p className="font-mono text-[12px]">
            {op.method} /v1{op.path}
          </p>
          <p className="text-[13px] text-ink-2 mt-1">
            {op.cost ? `Costs ${op.cost}. ` : ""}
            {op.description}
          </p>
        </div>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={8} spellCheck={false} className="font-mono text-[12px] leading-[18px] rounded-[6px] border border-line-strong p-2.5 bg-card" aria-label="Input JSON" />
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await fetch("/api/playground", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, input: JSON.parse(input || "{}"), projectId }) });
                setOut(await res.json());
              } catch (e) {
                setOut({ status: 0, ms: 0, body: { error: (e as Error).message } });
              } finally {
                setBusy(false);
              }
            }}
            className="h-8 px-3 rounded-[6px] bg-accent text-white text-[13px] font-medium hover:bg-accent-ink disabled:opacity-60"
          >
            {busy ? "Running" : op.write ? "Run (makes changes)" : "Run"}
          </button>
          {out && (
            <span className={`text-[12px] font-mono ${out.status >= 400 || out.status === 0 ? "text-neg" : "text-ink-3"}`}>
              {out.status} in {out.ms} ms
            </span>
          )}
        </div>
        {out && <pre className="font-mono text-[11px] leading-[16px] bg-raised p-3 rounded-[6px] overflow-auto max-h-[420px]">{JSON.stringify(out.body, null, 2)}</pre>}
        <details>
          <summary className="text-[12px] text-ink-2 cursor-pointer">curl</summary>
          <pre className="mt-2 font-mono text-[11px] leading-[16px] bg-raised p-3 rounded-[6px] overflow-x-auto">{curl}</pre>
        </details>
      </div>
    </div>
  );
}
