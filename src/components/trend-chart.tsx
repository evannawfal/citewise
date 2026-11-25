"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Series = { key: string; name: string; isBrand: boolean };

// The one main chart: visibility per day for the brand and its competitors.
// Brand in the accent; competitors in neutral steps; direct labels at the end.
const NEUTRALS = ["#3f3f46", "#8a8a91", "#b5764a", "#5a7fa8", "#a3a3a8", "#c4c4c9"];

export function TrendChart({ data, series }: { data: Record<string, number | string>[]; series: Series[] }) {
  if (data.length < 2) {
    return (
      <div className="h-[300px] grid place-items-center text-[13px] text-ink-2 text-center px-6">
        The trend needs answers from at least two days. It fills in as scheduled scans run.
      </div>
    );
  }
  const colored = series.map((s, i) => ({ ...s, color: s.isBrand ? "#23664c" : NEUTRALS[(i - 1 + NEUTRALS.length) % NEUTRALS.length] }));
  const last = data[data.length - 1];
  return (
    <div className="flex gap-4">
      <div className="h-[300px] flex-1 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid stroke="rgba(23,23,23,0.06)" vertical={false} />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 11, fill: "#6e6e6e", fontFamily: "var(--font-geist-mono)" }}
              tickFormatter={(d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
              minTickGap={24}
            />
            <YAxis tickLine={false} axisLine={false} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={{ fontSize: 11, fill: "#6e6e6e", fontFamily: "var(--font-geist-mono)" }} tickFormatter={(v) => `${v}%`} />
            <Tooltip
              cursor={{ stroke: "rgba(23,23,23,0.15)" }}
              contentStyle={{ borderRadius: 10, border: "1px solid rgba(23,23,23,0.1)", boxShadow: "0 8px 24px rgba(0,0,0,0.06)", fontSize: 12 }}
              formatter={(v, name) => [`${v}%`, name]}
              labelFormatter={(d) => `${new Date(String(d) + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} (UTC)`}
            />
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
  );
}
