"use client";

import { useRef, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const TICK = { fontSize: 11, fill: "var(--color-ink-3)", fontFamily: "var(--font-mono)" };
const TIP = { background: "var(--color-raised)", color: "var(--color-ink)", borderRadius: 4, border: "1px solid var(--color-line-strong)", boxShadow: "var(--shadow-pop)", fontSize: 12 };
// First series in the accent, the rest in neutral steps
const COLORS = ["var(--color-s1)", "var(--color-s2)", "var(--color-s3)", "var(--color-s4)", "var(--color-s5)", "var(--color-s6)"];

// A chart the agent drew from data it read with its tools.
export function SmallChart({ title, chartType, data, xKey, series, height = 220 }: { title?: string; chartType: "bar" | "line"; data: Record<string, string | number>[]; xKey: string; series: string[]; height?: number }) {
  return (
    <figure className="border border-line rounded-[4px] p-3 bg-card">
      {title && <figcaption className="text-[12px] text-ink-2 mb-2">{title}</figcaption>}
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          {chartType === "bar" ? (
            <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -16 }}>
              <CartesianGrid stroke="var(--color-line)" vertical={false} />
              <XAxis dataKey={xKey} tickLine={false} axisLine={false} tick={TICK} minTickGap={8} />
              <YAxis tickLine={false} axisLine={false} tick={TICK} />
              <Tooltip contentStyle={TIP} cursor={{ fill: "var(--color-hover)" }} />
              {series.map((k, i) => (
                <Bar key={k} dataKey={k} fill={COLORS[i % COLORS.length]} radius={[3, 3, 0, 0]} isAnimationActive={false} />
              ))}
            </BarChart>
          ) : (
            <LineChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -16 }}>
              <CartesianGrid stroke="var(--color-line)" vertical={false} />
              <XAxis dataKey={xKey} tickLine={false} axisLine={false} tick={TICK} minTickGap={16} />
              <YAxis tickLine={false} axisLine={false} tick={TICK} />
              <Tooltip contentStyle={TIP} />
              {series.map((k, i) => (
                <Line key={k} type="monotone" dataKey={k} stroke={COLORS[i % COLORS.length]} strokeWidth={i === 0 ? 2 : 1.25} dot={false} isAnimationActive={false} />
              ))}
            </LineChart>
          )}
        </ResponsiveContainer>
      </div>
      {series.length > 1 && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-2">
          {series.map((k, i) => (
            <li key={k} className="flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
              {k}
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}

// Textarea that submits its form with Ctrl or Cmd + Enter.
export function Composer({ name, placeholder, disabled, rows = 3, defaultValue }: { name: string; placeholder?: string; disabled?: boolean; rows?: number; defaultValue?: string }) {
  return (
    <textarea
      name={name}
      rows={rows}
      required
      disabled={disabled}
      defaultValue={defaultValue}
      placeholder={placeholder}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }
      }}
      className="w-full rounded-[4px] border border-line-strong bg-card px-3 py-2.5 text-[14px] leading-[22px] placeholder:text-ink-3 focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15 resize-y"
    />
  );
}

// Drop a CSV (or pick one); its text goes into a hidden field and the form
// submits. Files never leave the browser except as that field.
export function CsvDrop({ name, children }: { name: string; children?: ReactNode }) {
  const [over, setOver] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const hidden = useRef<HTMLInputElement>(null);
  const read = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    if (hidden.current) hidden.current.value = text;
    setFile(`${f.name}, ${text.split(/\r?\n/).filter(Boolean).length - 1} rows`);
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void read(e.dataTransfer.files[0]);
      }}
      className={`rounded-[4px] border border-dashed px-4 py-6 text-center text-[13px] transition-colors duration-150 ${over ? "border-accent bg-mark-soft" : "border-line-strong bg-raised"}`}
    >
      <input ref={hidden} type="hidden" name={name} />
      <p className="text-ink-2">{file ?? "Drop a CSV file here"}</p>
      <label className="mt-2 inline-block text-[12px] text-ink-2 underline underline-offset-2 cursor-pointer">
        or choose a file
        <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void read(e.target.files?.[0])} />
      </label>
      {children}
    </div>
  );
}

// Render a slideshow slide at Instagram's 4:5 and download it as a PNG.
export function SlideCanvas({ heading, body, index, total, style, brand }: { heading: string; body?: string; index: number; total: number; style: "light" | "dark" | "accent"; brand: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const bg = style === "dark" ? "#1b1b18" : style === "accent" ? "#f7d94c" : "#f6f6f3";
  const fg = style === "dark" ? "#f6f6f3" : "#1b1b18";
  const draw = (c: HTMLCanvasElement | null) => {
    if (!c) return;
    const g = c.getContext("2d");
    if (!g) return;
    const W = 1080;
    const H = 1350;
    c.width = W;
    c.height = H;
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.fillStyle = fg;
    const wrap = (text: string, size: number, weight: number, y: number, maxLines: number) => {
      g.font = `${weight} ${size}px ${getComputedStyle(document.body).fontFamily}`;
      const words = text.split(/\s+/);
      let line = "";
      let lines = 0;
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (g.measureText(test).width > W - 160 && line) {
          g.fillText(line, 80, y);
          y += size * 1.2;
          line = w;
          if (++lines >= maxLines) return y;
        } else line = test;
      }
      if (line) g.fillText(line, 80, y);
      return y + size * 1.2;
    };
    const y = wrap(heading, index === 0 ? 96 : 72, 600, index === 0 ? 520 : 300, 6);
    if (body) {
      g.globalAlpha = 0.8;
      wrap(body, 44, 400, y + 40, 10);
      g.globalAlpha = 1;
    }
    g.font = `500 32px ${getComputedStyle(document.body).fontFamily}`;
    g.globalAlpha = 0.6;
    g.fillText(brand, 80, H - 90);
    g.textAlign = "right";
    g.fillText(`${index + 1}/${total}`, W - 80, H - 90);
    g.textAlign = "left";
    g.globalAlpha = 1;
  };
  return (
    <div className="grid gap-1.5">
      <canvas
        ref={(c) => {
          ref.current = c;
          draw(c);
        }}
        className="w-full aspect-[4/5] rounded-[3px] border border-line"
        aria-label={heading}
      />
      <button
        type="button"
        className="text-[12px] text-ink-2 hover:text-ink underline underline-offset-2 justify-self-start"
        onClick={() => {
          const a = document.createElement("a");
          a.href = ref.current!.toDataURL("image/png");
          a.download = `slide-${index + 1}.png`;
          a.click();
        }}
      >
        Download PNG
      </button>
    </div>
  );
}
