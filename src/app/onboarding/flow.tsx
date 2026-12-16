"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { X, Plus } from "lucide-react";
import { suggestProjectSetup, createProjectFromSetup, type SuggestState } from "../actions";
import { SubmitButton } from "@/components/client";
import type { PlatformId } from "@/db/schema";
import type { SetupSuggestionT } from "@/lib/services/onboarding";

const input =
  "h-8 w-full rounded-[3px] border border-line-strong bg-card px-2.5 text-[13px] placeholder:text-ink-3 focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15";

type Engine = { id: PlatformId; label: string; connected: boolean; requires: string; addon: boolean; usd: number | null };

export function Flow({ engines, modelAvailable }: { engines: Engine[]; modelAvailable: boolean }) {
  const [state, suggest] = useActionState<SuggestState, FormData>(suggestProjectSetup, null);
  if (state?.suggestion) return <Review key={state.domain} state={state} engines={engines} />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[1fr_300px] gap-10">
      <form action={suggest} className="grid gap-5 max-w-[520px]">
        <div>
          <p className="text-[12px] text-ink-3">Step 1 of 2</p>
          <h1 className="text-[24px] leading-[30px] font-medium mt-1">Which company should we track?</h1>
          <p className="text-[13px] text-ink-2 mt-2">We read your homepage and propose buyer questions, topics and competitors. You review all of it before anything is tracked.</p>
        </div>
        <label className="grid gap-1.5">
          <span className="text-[12px] font-medium text-ink-2">Website</span>
          <input name="domain" required placeholder="yourcompany.com" className={input} autoFocus />
        </label>
        <label className="grid gap-1.5">
          <span className="text-[12px] font-medium text-ink-2">What you sell, in a sentence (optional)</span>
          <input name="description" placeholder="Scheduling software for physiotherapy clinics" className={input} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1.5">
            <span className="text-[12px] font-medium text-ink-2">Market</span>
            <select name="market" defaultValue="United States" className={input}>
              {["United States", "Canada", "United Kingdom", "Australia", "Germany", "France"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5">
            <span className="text-[12px] font-medium text-ink-2">Prompts to suggest</span>
            <select name="count" defaultValue="50" className={input}>
              {[20, 30, 50].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <input type="hidden" name="locale" value="en-US" />
        {state?.error && <p className="text-[13px] text-neg">{state.error}</p>}
        {!modelAvailable && <p className="text-[13px] text-warn">No analysis model is configured, so prompts will not be suggested. You can still add them by hand.</p>}
        <div>
          <SubmitButton variant="primary" pendingText="Reading your site and writing questions">
            Suggest a setup
          </SubmitButton>
          <p className="text-[12px] text-ink-3 mt-2">Takes about a minute: we read your homepage, then write the questions.</p>
        </div>
      </form>
      <aside className="text-[13px]">
        <p className="font-medium">Answer engines</p>
        <p className="text-ink-2 mt-1">You pick which of these to scan in the next step, and can change it later in Settings.</p>
        <ul className="mt-3 grid gap-2">
          {engines.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-2">
              <span>{e.label}</span>
              {e.connected ? (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-2">
                  <span className="size-1.5 rounded-full bg-pos" />
                  Connected
                </span>
              ) : (
                <span className="text-[12px] text-ink-3" title={`Needs ${e.requires}`}>
                  Not connected
                </span>
              )}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

type PromptRow = SetupSuggestionT["prompts"][number] & { on: boolean };

const SCOPES = [
  { key: "niche", title: "Your niche", body: "From your site: the situations you are built for. Most companies do well here." },
  { key: "category", title: "Your category", body: "From the category name alone, never your site: what anyone shopping the category asks. This shows who AIs name for the market as a whole." },
] as const;

function Review({ state, engines }: { state: NonNullable<SuggestState>; engines: Engine[] }) {
  const s = state.suggestion!;
  const [name, setName] = useState(s.brandName);
  const [aliases, setAliases] = useState(s.aliases.join(", "));
  const [description, setDescription] = useState(s.description);
  const [audience, setAudience] = useState(s.audience);
  const [category, setCategory] = useState(s.category);
  const [competitors, setCompetitors] = useState(s.competitors);
  const [facts, setFacts] = useState(s.facts);
  const [prompts, setPrompts] = useState<PromptRow[]>(s.prompts.map((p) => ({ ...p, on: true })));
  const [newPrompt, setNewPrompt] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const topics = useMemo(() => [...new Set(prompts.map((p) => p.topic))], [prompts]);
  const chosen = prompts.filter((p) => p.on && p.text.trim());
  const connected = engines.filter((e) => e.connected);
  // Add-ons cost many times more per answer, so they start off
  const [engineIds, setEngineIds] = useState(() => connected.filter((e) => !e.addon || connected.length === 1).map((e) => e.id));
  const scanning = connected.filter((e) => engineIds.includes(e.id));
  const firstScanUsd = scanning.reduce((t, e) => t + (e.usd ?? 0), 0) * chosen.length;

  const submit = (scanNow: boolean) =>
    start(async () => {
      setError(null);
      try {
        await createProjectFromSetup({
          name: name.trim(),
          domain: state.domain!,
          market: state.market!,
          locale: state.locale!,
          description,
          audience,
          category,
          aliases: aliases.split(",").map((x) => x.trim()).filter(Boolean),
          products: s.products,
          facts: facts.filter((f) => f.label.trim() && f.value.trim()),
          competitors: competitors.filter((c) => c.name.trim()),
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          prompts: chosen.map(({ on: _on, ...p }) => p),
          platforms: connected.length ? engineIds : undefined,
          scanNow,
        });
      } catch (e) {
        if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
        setError((e as Error).message);
      }
    });

  return (
    <div className="grid gap-8">
      <div>
        <p className="text-[12px] text-ink-3">Step 2 of 2: {state.domain}</p>
        <h1 className="text-[24px] leading-[30px] font-medium mt-1">Review what we will track</h1>
        {state.note && <p className="text-[13px] text-warn mt-2">{state.note}</p>}
      </div>

      <section className="grid md:grid-cols-2 gap-4">
        <label className="grid gap-1.5">
          <span className="text-[12px] font-medium text-ink-2">Brand name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={input} />
        </label>
        <label className="grid gap-1.5">
          <span className="text-[12px] font-medium text-ink-2">Other names and spellings (comma separated)</span>
          <input value={aliases} onChange={(e) => setAliases(e.target.value)} className={input} placeholder="Product names, old names, abbreviations" />
        </label>
        <label className="grid gap-1.5 md:col-span-2">
          <span className="text-[12px] font-medium text-ink-2">Positioning</span>
          <input value={description} onChange={(e) => setDescription(e.target.value)} className={input} />
        </label>
        <label className="grid gap-1.5">
          <span className="text-[12px] font-medium text-ink-2">Audience</span>
          <input value={audience} onChange={(e) => setAudience(e.target.value)} className={input} />
        </label>
        <label className="grid gap-1.5">
          <span className="text-[12px] font-medium text-ink-2">Product category, as buyers search for it</span>
          <input value={category} onChange={(e) => setCategory(e.target.value)} className={input} placeholder="invoicing software" />
        </label>
      </section>

      <section>
        <h2 className="text-[14px] font-medium">Competitors</h2>
        <p className="text-[13px] text-ink-2 mt-1">Answers are compared against these. Others that appear in answers are suggested later.</p>
        <ul className="mt-3 grid gap-2">
          {competitors.map((c, i) => (
            <li key={i} className="grid grid-cols-[1fr_1fr_32px] gap-2">
              <input aria-label="Competitor name" value={c.name} onChange={(e) => setCompetitors(competitors.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={input} />
              <input aria-label="Competitor domain" value={c.domain} onChange={(e) => setCompetitors(competitors.map((x, j) => (j === i ? { ...x, domain: e.target.value } : x)))} className={input} placeholder="domain.com" />
              <button type="button" aria-label={`Remove ${c.name}`} onClick={() => setCompetitors(competitors.filter((_, j) => j !== i))} className="size-8 grid place-items-center rounded-[3px] text-ink-3 hover:bg-raised hover:text-ink">
                <X className="size-4" strokeWidth={1.5} />
              </button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setCompetitors([...competitors, { name: "", domain: "" }])} className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
          <Plus className="size-3.5" strokeWidth={1.5} /> Add competitor
        </button>
      </section>

      <section>
        <h2 className="text-[14px] font-medium">Brand facts</h2>
        <p className="text-[13px] text-ink-2 mt-1">Used to flag answers that get your pricing or features wrong, and the only facts drafts may state.</p>
        <ul className="mt-3 grid gap-2">
          {facts.map((f, i) => (
            <li key={i} className="grid grid-cols-[200px_1fr_32px] gap-2">
              <input aria-label="Fact label" value={f.label} onChange={(e) => setFacts(facts.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} className={input} />
              <input aria-label="Fact value" value={f.value} onChange={(e) => setFacts(facts.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} className={input} />
              <button type="button" aria-label="Remove fact" onClick={() => setFacts(facts.filter((_, j) => j !== i))} className="size-8 grid place-items-center rounded-[3px] text-ink-3 hover:bg-raised hover:text-ink">
                <X className="size-4" strokeWidth={1.5} />
              </button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setFacts([...facts, { label: "", value: "" }])} className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
          <Plus className="size-3.5" strokeWidth={1.5} /> Add fact
        </button>
      </section>

      <section>
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-[14px] font-medium">Buyer questions</h2>
          <span className="font-mono text-[12px] text-ink-3">{chosen.length} selected</span>
        </div>
        <p className="text-[13px] text-ink-2 mt-1">Written the way buyers type them, without your name. Untick any that do not fit; edit wording freely.</p>
        {SCOPES.map((sc) => {
          const inScope = topics.filter((t) => prompts.some((p) => p.topic === t && p.scope === sc.key));
          if (!inScope.length) return null;
          return (
            <div key={sc.key} className="mt-6">
              <h3 className="text-[13px] font-medium">{sc.title}</h3>
              <p className="text-[12px] text-ink-3 mt-0.5">{sc.body}</p>
        <div className="mt-3 grid gap-6">
          {inScope.map((t) => (
            <div key={t}>
              <p className="text-[12px] text-ink-3 mb-2">{t}</p>
              <ul className="grid gap-1">
                {prompts.map((p, i) =>
                  p.topic !== t || p.scope !== sc.key ? null : (
                    <li key={i} className="flex items-center gap-3">
                      <input type="checkbox" checked={p.on} onChange={(e) => setPrompts(prompts.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} className="size-4 accent-mark" aria-label="Track this prompt" />
                      <input value={p.text} onChange={(e) => setPrompts(prompts.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} className={input + (p.on ? "" : " text-ink-3")} />
                      <span className="w-[76px] shrink-0 text-[12px] text-ink-3">{p.persona}</span>
                    </li>
                  ),
                )}
              </ul>
            </div>
          ))}
        </div>
            </div>
          );
        })}
        <div className="mt-4 flex gap-2">
          <input value={newPrompt} onChange={(e) => setNewPrompt(e.target.value)} placeholder="Add a question" className={input} />
          <button
            type="button"
            className="h-8 px-3 rounded-[3px] border border-line-strong bg-card text-[13px] font-medium hover:bg-raised"
            onClick={() => {
              if (!newPrompt.trim()) return;
              setPrompts([...prompts, { text: newPrompt.trim(), topic: topics[0] ?? "General", persona: "discoverer", intent: "awareness", scope: "niche", keyword: null, on: true }]);
              setNewPrompt("");
            }}
          >
            Add
          </button>
        </div>
      </section>

      {connected.length > 0 && (
        <section>
          <h2 className="text-[14px] font-medium">Engines</h2>
          <p className="text-[13px] text-ink-2 mt-1">Every question goes to each engine you tick. Engines often name different brands, so one cannot stand in for another. You can change this later in Settings.</p>
          <ul className="mt-3 grid gap-1.5">
            {connected.map((e) => (
              <li key={e.id}>
                <label className="inline-flex items-center gap-2 text-[13px]">
                  <input type="checkbox" checked={engineIds.includes(e.id)} onChange={(ev) => setEngineIds(ev.target.checked ? [...engineIds, e.id] : engineIds.filter((x) => x !== e.id))} className="size-4 accent-mark" />
                  {e.label}
                  <span className="text-[12px] text-ink-3">
                    {e.addon && "add-on, "}
                    {e.usd == null ? "priced by your vendor" : `about US$${e.usd} an answer`}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="sticky bottom-0 -mx-6 px-6 py-4 bg-page/95 backdrop-blur border-t border-line flex flex-wrap items-center justify-between gap-4">
        <p className="text-[13px] text-ink-2">
          {scanning.length
            ? `First scan: ${chosen.length} questions on ${scanning.map((e) => e.label).join(", ")}, ${chosen.length * scanning.length} answers, about US$${firstScanUsd.toFixed(2)}.`
            : connected.length
              ? "Tick at least one engine."
              : "No answer engine is connected, so there is nothing to scan yet. Save now. Once an engine is set up on the server (Integrations shows which), run the first scan."}
        </p>
        <div className="flex items-center gap-2">
          {error && <span className="text-[13px] text-neg">{error}</span>}
          <button type="button" disabled={pending || (connected.length > 0 && !scanning.length)} onClick={() => submit(false)} className="h-8 px-3 rounded-[3px] border border-line-strong bg-card text-[13px] font-medium hover:bg-raised disabled:opacity-60">
            Save without scanning
          </button>
          <button type="button" disabled={pending || !chosen.length || !name.trim() || !scanning.length} title={connected.length ? undefined : "Connect an answer engine first"} onClick={() => submit(true)} className="h-8 px-3 rounded-[3px] bg-accent text-on-accent text-[13px] font-medium hover:bg-accent-ink disabled:opacity-60">
            {pending ? "Creating" : "Start tracking"}
          </button>
        </div>
      </footer>
    </div>
  );
}
