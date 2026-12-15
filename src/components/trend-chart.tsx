"use client";

import Link from "next/link";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Series = { key: string; name: string; isBrand: boolean };
// A plan action marked done: `date` is the UTC day (YYYY-MM-DD) it was completed.
export type TrendMark = { date: string; label: string; href?: string };

const LEGEND_MARKS = 4;
const fmtDay = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// The one main chart: visibility per day for the brand and its competitors.
// Brand in the accent; competitors in neutral steps; direct labels at the end.
const NEUTRALS = ["var(--color-s2)", "var(--color-s3)", "var(--color-s4)", "var(--color-s5)", "var(--color-s6)"];

export function TrendChart({ data, series, marks = [] }: { data: Record<string, number | string>[]; series: Series[]; marks?: TrendMark[] }) {
  if (data.length < 2) {
    return (
      <div className="h-[300px] grid place-items-center text-[13px] text-ink-2 text-center px-6">
        The trend needs answers from at least two days. It fills in as scheduled scans run.
      </div>
    );
  }
  const colored = series.map((s, i) => ({ ...s, color: s.isBrand ? "var(--color-s1)" : NEUTRALS[(i - 1 + NEUTRALS.length) % NEUTRALS.length] }));
  const last = data[data.length - 1];
  // Chart days are the only x positions, so a fix lands on the first day the
  // chart has at or after it. Fixes before the charted window are left off.
  const days = data.map((d) => String(d.date));
  const placed = marks
    .map((m) => ({ ...m, at: days.find((d) => d >= m.date) }))
    .filter((m): m is TrendMark & { at: string } => !!m.at && m.date >= days[0])
    .sort((a, b) => a.date.localeCompare(b.date));
  const lineDays = [...new Set(placed.map((m) => m.at))];
  const recent = placed.slice(-LEGEND_MARKS).reverse();
  return (
    <div>
      <div className="flex gap-4">
        <div className="h-[300px] flex-1 min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
              <CartesianGrid stroke="var(--color-line)" vertical={false} />
              <XAxis
                dataKey="date"
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: "var(--color-ink-3)", fontFamily: "var(--font-mono)" }}
                tickFormatter={(d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
                minTickGap={24}
              />
              <YAxis tickLine={false} axisLine={false} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={{ fontSize: 11, fill: "var(--color-ink-3)", fontFamily: "var(--font-mono)" }} tickFormatter={(v) => `${v}%`} />
              <Tooltip
                cursor={{ stroke: "var(--color-line-strong)" }}
                contentStyle={{ background: "var(--color-raised)", color: "var(--color-ink)", borderRadius: 4, border: "1px solid var(--color-line-strong)", boxShadow: "var(--shadow-pop)", fontSize: 12 }}
                formatter={(v, name) => [`${v}%`, name]}
                labelFormatter={(d) => `${new Date(String(d) + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} (UTC)`}
              />
              {lineDays.map((d) => (
                <ReferenceLine key={d} x={d} stroke="var(--color-ink-3)" strokeOpacity={lineDays.length > 8 ? 0.28 : 0.55} strokeDasharray="3 3" />
              ))}
              {colored
                .slice()
                .reverse()
                .map((s) => (
                  <Line
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.name}
                    stroke={s.color}
                    strokeWidth={s.isBrand ? 2.25 : 1.25}
                    dot={s.isBrand ? { r: 2.5, fill: s.color, strokeWidth: 0 } : false}
                    activeDot={{ r: 3.5 }}
                    isAnimationActive={false}
                  />
                ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
        <ul className="w-[148px] shrink-0 hidden md:flex flex-col justify-center gap-1.5 text-[12px]">
          {colored
            .map((s) => ({ ...s, v: Number(last[s.key] ?? 0) }))
            .sort((a, b) => b.v - a.v)
            .map((s) => (
              <li key={s.key} className="flex items-center gap-2 min-w-0">
                <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: s.color }} />
                <span className={s.isBrand ? "font-medium truncate" : "text-ink-2 truncate"}>{s.name}</span>
                <span className="ml-auto font-mono text-ink-3 tnum">{s.v.toFixed(0)}%</span>
              </li>
            ))}
        </ul>
      </div>
      {recent.length > 0 && (
        <div className="mt-3 pt-3 border-t border-line text-[12px] text-ink-2">
          <p className="text-ink-3">Dashed lines mark days a plan action was marked done{placed.length > recent.length ? `; latest ${recent.length} of ${placed.length} listed` : ""}.</p>
          <ul className="mt-1.5 grid gap-1">
            {recent.map((m, i) => (
              <li key={`${m.date}-${i}`} className="flex gap-2 min-w-0">
                <span className="font-mono text-ink-3 tnum shrink-0">{fmtDay(m.date)}</span>
                {m.href ? (
                  <Link href={m.href} className="truncate hover:underline underline-offset-4">
                    {m.label}
                  </Link>
                ) : (
                  <span className="truncate">{m.label}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
