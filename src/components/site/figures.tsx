import type { ReactNode } from "react";

// Product views for the public site, drawn with the app's own tokens. Every
// company here is fictional and the numbers agree with each other: 160
// answers, Ledgerline named in 61.

const ANSWERS = 160;
const BOARD = [
  { name: "Fernbill", n: 104 },
  { name: "Harborpay", n: 83 },
  { name: "Ledgerline", n: 61, you: true },
  { name: "Tidemark", n: 48 },
  { name: "Pennywell", n: 29 },
];
const pct = (n: number, d = ANSWERS) => `${Math.round((n / d) * 100)}%`;

export function Window({ title, meta, children, className = "" }: { title: string; meta?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 border border-line-strong bg-card ${className}`}>
      <div className="flex h-11 items-center justify-between gap-3 border-b border-line-strong px-4 text-[13px]">
        <span className="truncate font-medium">{title}</span>
        {meta && <span className="shrink-0 font-mono text-[12px] text-ink-3">{meta}</span>}
      </div>
      {children}
    </div>
  );
}

export const Sample = () => <p className="mt-3 font-mono text-[12px] text-ink-3">Sample data about fictional companies</p>;

const Bars = ({ widths }: { widths: number[] }) => (
  <span aria-hidden className="flex flex-wrap content-start items-center gap-x-1.5">
    {widths.map((w, i) => (
      <span key={i} className="flex h-[26px] items-center" style={{ width: `${w}%` }}>
        <span className="covered w-full" />
      </span>
    ))}
  </span>
);

// The hero: an answer with everything covered except the line about you.
export function CoveredAnswer() {
  return (
    <figure className="w-full">
      <div className="border border-line-strong bg-card">
        <div className="border-b border-line-strong px-5 py-4">
          <p className="font-mono text-[12px] text-ink-3">Asked in ChatGPT</p>
          <p className="mt-1 text-[16px] leading-[23px]">What is the best invoicing app for a freelancer?</p>
        </div>
        <ol className="grid gap-4 px-5 py-6 text-[16px] leading-[26px]">
          <li className="grid grid-cols-[24px_1fr]">
            <span className="font-mono text-ink-3">1</span>
            <Bars widths={[22, 34, 18, 12, 41, 26]} />
          </li>
          <li className="grid grid-cols-[24px_1fr]">
            <span className="font-mono text-ink-3">2</span>
            <Bars widths={[17, 28, 38, 33, 20]} />
          </li>
          <li className="grid grid-cols-[24px_1fr]">
            <span className="font-mono text-ink-3">3</span>
            <span>
              <span className="uncover font-medium">Ledgerline</span> takes card and ACH payments, but has no free trial.
            </span>
          </li>
          <li className="grid grid-cols-[24px_1fr]">
            <span className="font-mono text-ink-3">4</span>
            <Bars widths={[29, 15, 36, 24]} />
          </li>
        </ol>
        <dl className="grid grid-cols-3 divide-x divide-line-strong border-t border-line-strong text-[13px] leading-[18px]">
          {[
            ["Position", "3 of 4"],
            ["Your page cited", "No"],
            ["Fact check", "Wrong: free trial"],
          ].map(([k, v]) => (
            <div key={k} className="px-3 py-3 sm:px-4">
              <dt className="text-ink-3">{k}</dt>
              <dd className="mt-0.5 font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <Sample />
    </figure>
  );
}

const NAV = ["Overview", "Plan", "Prompts", "Competitors", "Answers", "Sources", "Accuracy", "Research", "Content", "Workflows"];

export function ProductView() {
  return (
    <figure>
      <div className="grid overflow-hidden border border-line-strong bg-page md:grid-cols-[200px_1fr]">
        <div className="hidden border-r border-line bg-rail p-4 md:block">
          <p className="text-[13px] font-medium">Ledgerline</p>
          <p className="text-[12px] text-ink-3">ledgerline.example</p>
          <ul className="mt-5 grid gap-0.5 text-[13px] text-ink-2">
            {NAV.map((n) => (
              <li key={n} className="flex h-8 items-center">
                <span className={n === "Overview" ? "hl font-medium text-ink" : ""}>{n}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-w-0 p-4 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-[20px] font-medium tracking-[-0.02em]">Overview</p>
            <p className="font-mono text-[12px] text-ink-3">40 questions, 4 engines, 160 answers</p>
          </div>
          <div className="mt-5 grid border border-line-strong bg-card sm:grid-cols-3 sm:divide-x sm:divide-line-strong">
            {[
              ["Named in answers", pct(61), "61/160"],
              ["Your site cited", pct(22), "22/160"],
              ["Named first", pct(14), "14/160"],
            ].map(([k, v, f]) => (
              <div key={k} className="border-b border-line p-4 last:border-b-0 sm:border-b-0">
                <p className="text-[13px] text-ink-3">{k}</p>
                <p className="mt-2 flex items-baseline gap-2">
                  <span className="text-[30px] font-medium leading-none tracking-[-0.03em]">{v}</span>
                  <span className="font-mono text-[12px] text-ink-3">{f}</span>
                </p>
              </div>
            ))}
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <div className="min-w-0 border border-line-strong bg-card p-4">
              <p className="text-[13px] font-medium">Share of answers naming each company</p>
              <ul className="mt-4 grid gap-3">
                {BOARD.map((b) => (
                  <li key={b.name} className="grid grid-cols-[76px_1fr_68px] items-center gap-3 text-[13px]">
                    <span className={b.you ? "font-medium" : "text-ink-2"}>{b.name}</span>
                    <span className="h-5 bg-raised">
                      <span className={`block h-full ${b.you ? "bg-mark" : "bg-s6"}`} style={{ width: pct(b.n) }} />
                    </span>
                    <span className="text-right font-mono text-[12px] text-ink-2">
                      {pct(b.n)} <span className="text-ink-3">{b.n}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="min-w-0 border border-line-strong bg-card p-4">
              <p className="text-[13px] font-medium">Do next</p>
              <ul className="mt-2 text-[13px]">
                {["Correct the free trial claim", "Compare Ledgerline and Fernbill", "Let OAI-SearchBot read /pricing"].map((x) => (
                  <li key={x} className="border-b border-line py-3 last:border-b-0">
                    {x}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
      <Sample />
    </figure>
  );
}

const WEEKS = ["Nov 3", "Nov 10", "Nov 17", "Nov 24", "Dec 1", "Dec 8"];
const LINES = [
  { name: "Fernbill", v: [66, 68, 64, 67, 64, 65], color: "var(--s3)" },
  { name: "Tidemark", v: [34, 32, 35, 31, 32, 30], color: "var(--s6)" },
  { name: "Ledgerline", v: [19, 21, 20, 28, 33, 38], color: "var(--s1)", you: true },
];

export function TrendFigure() {
  const W = 720;
  const H = 240;
  const x = (i: number) => 44 + (i * (W - 64)) / (WEEKS.length - 1);
  const y = (v: number) => 12 + (1 - v / 80) * (H - 44);
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="hidden w-full sm:block" role="img" aria-label="Ledgerline rises from 19 to 38 percent of answers between November 3 and December 8, while Fernbill stays near 65 and Tidemark near 32.">
        {[0, 20, 40, 60, 80].map((v) => (
          <g key={v}>
            <line x1="44" x2={W - 20} y1={y(v)} y2={y(v)} stroke="var(--line)" />
            <text x="36" y={y(v) + 4} textAnchor="end" fontSize="12" fontFamily="var(--font-mono)" fill="var(--ink-3)">
              {v}%
            </text>
          </g>
        ))}
        {WEEKS.map((w, i) => (
          <text key={w} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === WEEKS.length - 1 ? "end" : "middle"} fontSize="12" fontFamily="var(--font-mono)" fill="var(--ink-3)">
            {w}
          </text>
        ))}
        <line x1={x(2)} x2={x(2)} y1={y(80)} y2={y(0)} stroke="var(--ink-3)" strokeDasharray="3 4" />
        <text x={x(2) + 8} y={y(80) + 12} fontSize="12" fill="var(--ink-2)">
          Comparison page published
        </text>
        {LINES.map((l) => (
          <polyline key={l.name} points={l.v.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" stroke={l.color} strokeWidth={l.you ? 3 : 1.5} strokeLinejoin="round" />
        ))}
      </svg>
      <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[14px]">
        {[...LINES].reverse().map((l) => (
          <li key={l.name} className="flex items-center gap-2">
            <span aria-hidden className="h-0.5 w-4" style={{ background: l.color }} />
            <span className={l.you ? "font-medium" : "text-ink-2"}>{l.name}</span>
            <span className="font-mono text-[13px] text-ink-3">
              {l.v[0]}% to {l.v[5]}%
            </span>
          </li>
        ))}
      </ul>
      <Sample />
    </figure>
  );
}

const QUESTIONS = [
  { q: "best invoicing software for freelancers", n: 3 },
  { q: "fernbill alternatives", n: 4 },
  { q: "invoicing app with ach payments", n: 2 },
  { q: "cheapest way to invoice clients abroad", n: 0 },
  { q: "invoice software for a two person studio", n: 1 },
  { q: "how to charge late fees on invoices", n: 0 },
];

export function QuestionList() {
  return (
    <Window title="Tracked questions" meta="Named by">
      <ul>
        {QUESTIONS.map((x) => (
          <li key={x.q} className="flex min-h-11 items-center justify-between gap-4 border-b border-line px-4 py-2.5 text-[15px] last:border-b-0">
            <span className="min-w-0">{x.q}</span>
            <span className={`shrink-0 font-mono text-[13px] ${x.n ? "text-ink" : "text-neg"}`}>{x.n}/4 engines</span>
          </li>
        ))}
      </ul>
    </Window>
  );
}

const SOURCES = [
  { k: "Review sites", n: 118 },
  { k: "Reddit and forums", n: 84 },
  { k: "Competitor sites", n: 71 },
  { k: "News and blogs", n: 49 },
  { k: "Your site", n: 22, you: true },
];
const CITED = SOURCES.reduce((a, b) => a + b.n, 0);

export function SourceShare() {
  return (
    <Window title="Where the answers come from" meta={`${CITED} citations`}>
      <ul className="grid gap-4 p-4 sm:p-5">
        {SOURCES.map((x) => (
          <li key={x.k} className="grid grid-cols-[132px_1fr_44px] items-center gap-3 text-[14px]">
            <span className={x.you ? "font-medium" : "text-ink-2"}>{x.k}</span>
            <span className={`h-3 ${x.you ? "bg-mark" : "bg-s6"}`} style={{ width: `${(x.n / SOURCES[0].n) * 100}%` }} />
            <span className="text-right font-mono text-[13px] text-ink-2">{pct(x.n, CITED)}</span>
          </li>
        ))}
      </ul>
    </Window>
  );
}

const PLAN = [
  { t: "Compare Ledgerline and Fernbill", k: "New page", s: "Draft ready" },
  { t: "Say what the free trial includes on /pricing", k: "Page edit", s: "Suggested" },
  { t: "Let OAI-SearchBot read /pricing", k: "Technical", s: "Pull request open" },
  { t: "Ask for a place in a freelancer tools roundup", k: "Outreach", s: "Suggested" },
  { t: "Answer a thread about ACH invoicing", k: "Community", s: "Suggested" },
  { t: "Correct the free trial claim", k: "Page edit", s: "Measuring" },
];

export function PlanTable() {
  return (
    <Window title="Plan" meta="6 actions">
      <ul>
        {PLAN.map((p, i) => (
          <li key={p.t} className="grid grid-cols-[24px_1fr] items-center gap-x-3 gap-y-1 border-b border-line px-4 py-3.5 last:border-b-0 sm:grid-cols-[24px_1fr_110px_140px]">
            <span className="font-mono text-[13px] text-ink-3">{i + 1}</span>
            <span className="min-w-0 text-[15px] leading-[21px]">{p.t}</span>
            <span className="col-start-2 text-[13px] text-ink-3 sm:col-start-auto">{p.k}</span>
            <span className="col-start-2 text-[13px] text-ink-2 sm:col-start-auto sm:text-right">{p.s}</span>
          </li>
        ))}
      </ul>
    </Window>
  );
}

export function DiffFigure() {
  return (
    <Window title="public/robots.txt" meta="Pull request">
      <pre className="overflow-x-auto py-4 font-mono text-[13px] leading-[22px]">
        <span className="block px-4 text-ink-3">{"  User-agent: *"}</span>
        <span className="block px-4 text-ink-3">{"  Allow: /"}</span>
        <span className="block px-4">{"  User-agent: OAI-SearchBot"}</span>
        <span className="block bg-neg-soft px-4 text-neg">{"- Disallow: /pricing"}</span>
        <span className="block bg-pos-soft px-4 text-pos">{"+ Allow: /pricing"}</span>
      </pre>
    </Window>
  );
}

export function ClaimFigure() {
  return (
    <Window title="Draft" meta="1 finding">
      <div className="grid gap-3 p-4 text-[15px] leading-[23px] sm:p-5">
        <p>Ledgerline accepts card and ACH payments on every plan.</p>
        <p>
          ACH payouts arrive in <span className="bg-warn-soft px-1 text-warn">two days</span>.
        </p>
        <p className="border-t border-line pt-3 text-[13px] leading-[19px] text-ink-2">No source for &quot;two days&quot;. Add one or remove the claim.</p>
      </div>
    </Window>
  );
}

export function ApiFigure({ base }: { base: string }) {
  return (
    <Window title="Read the plan over the API" meta="REST">
      <pre className="overflow-x-auto p-4 font-mono text-[13px] leading-[21px] text-ink-2">
        {`curl ${base}/api/v1/actions \\
  -H "Authorization: Bearer $VAYL_KEY" \\
  -H "X-Vayl-Project: $PROJECT_ID"`}
      </pre>
    </Window>
  );
}
