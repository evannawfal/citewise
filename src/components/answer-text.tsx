import type { ReactNode } from "react";

type Span = { start: number; end: number; isBrand: boolean; name: string };
type Cite = { position: number; end: number | null; url: string };

// Renders the answer exactly as returned: names are highlighted in place and
// each citation's number is placed where the provider attached it.
export function AnswerText({ text, spans, cites }: { text: string; spans: Span[]; cites: Cite[] }) {
  const marks = new Map<number, Cite[]>();
  for (const c of cites) {
    if (c.end == null || c.end > text.length) continue;
    const list = marks.get(c.end) ?? [];
    list.push(c);
    marks.set(c.end, list);
  }
  const points = [...new Set([0, text.length, ...spans.flatMap((s) => [s.start, s.end]), ...marks.keys()])].filter((x) => x >= 0 && x <= text.length).sort((a, b) => a - b);
  const out: ReactNode[] = [];
  for (let i = 0; i < points.length; i++) {
    const at = points[i];
    for (const c of marks.get(at) ?? [])
      out.push(
        <sup key={`c${at}-${c.position}`}>
          <a href={c.url} target="_blank" rel="noreferrer" title={c.url}>
            {c.position}
          </a>
        </sup>,
      );
    const next = points[i + 1];
    if (next == null) break;
    const chunk = text.slice(at, next);
    const span = spans.find((s) => s.start <= at && s.end >= next);
    out.push(
      span ? (
        <mark key={`m${at}`} data-brand={span.isBrand ? "true" : "false"} title={span.name}>
          {chunk}
        </mark>
      ) : (
        <span key={`t${at}`}>{chunk}</span>
      ),
    );
  }
  return <div className="answer-prose">{out}</div>;
}
