import Link from "next/link";
import type { ReactNode } from "react";
import type { Fraction as F } from "@/lib/metrics";

export function cx(...xs: (string | false | null | undefined)[]) {
  return xs.filter(Boolean).join(" ");
}

export const fmtPct = (p: number | null | undefined, digits = 0) => (p == null ? "n/a" : `${p.toFixed(digits)}%`);
export const fmtNum = (n: number | null | undefined) => (n == null ? "n/a" : n.toLocaleString("en-US"));

export function fmtDate(d: Date | string | null | undefined, withTime = false) {
  if (!d) return "never";
  const x = typeof d === "string" ? new Date(d) : d;
  return x.toLocaleString("en-US", withTime ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" } : { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function fmtAgo(d: Date | null | undefined) {
  if (!d) return "never";
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

// The signature: every rate shows the count behind it.
export function Fraction({ f, className }: { f: F; className?: string }) {
  return (
    <span className={cx("font-mono text-[12px] text-ink-3 tnum", className)} title={`${f.num} of ${f.den}`}>
      {f.num}/{f.den}
    </span>
  );
}

export function Rate({ f, digits = 0, href, strong }: { f: F; digits?: number; href?: string; strong?: boolean }) {
  const body = (
    <span className="inline-flex items-baseline gap-2 tnum">
      <span className={cx(strong && "font-medium")}>{fmtPct(f.pct, digits)}</span>
      <Fraction f={f} />
    </span>
  );
  return href ? (
    <Link href={href} className="hover:underline decoration-line-strong underline-offset-4">
      {body}
    </Link>
  ) : (
    body
  );
}

export function Delta({ value, unit = "pts", invert = false, compare = "vs prior period" }: { value: number | null; unit?: string; invert?: boolean; compare?: string }) {
  if (value == null) return null;
  const good = invert ? value < 0 : value > 0;
  const zero = Math.abs(value) < 0.05;
  return (
    <span className={cx("text-[12px] tnum", zero ? "text-ink-3" : good ? "text-pos" : "text-neg")}>
      {zero ? "No change" : `${value > 0 ? "+" : ""}${value.toFixed(1)} ${unit}`} <span className="text-ink-3">{compare}</span>
    </span>
  );
}

type BtnProps = { children: ReactNode; variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md"; className?: string; disabled?: boolean; title?: string };

const btnClass = ({ variant = "secondary", size = "md", className }: Omit<BtnProps, "children">) =>
  cx(
    "inline-flex items-center justify-center gap-2 rounded-[6px] font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none",
    size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8 px-3 text-[13px]",
    variant === "primary" && "bg-accent text-white hover:bg-accent-ink",
    variant === "secondary" && "bg-card text-ink border border-line-strong hover:bg-raised shadow-[0_1px_0_rgba(27,27,24,0.04)]",
    variant === "ghost" && "text-ink-2 hover:bg-raised hover:text-ink",
    variant === "danger" && "bg-card text-neg border border-line-strong hover:bg-neg-soft",
    className,
  );

export function Button({ type = "button", ...p }: BtnProps & { type?: "button" | "submit"; name?: string; value?: string; formAction?: (fd: FormData) => void }) {
  const { children, variant, size, className, disabled, title, name, value, formAction } = p;
  return (
    <button type={type} name={name} value={value} title={title} disabled={disabled} formAction={formAction} className={btnClass({ variant, size, className })}>
      {children}
    </button>
  );
}

export function ButtonLink({ href, children, variant, size, className, external }: BtnProps & { href: string; external?: boolean }) {
  return external ? (
    <a href={href} target="_blank" rel="noreferrer" className={btnClass({ variant, size, className })}>
      {children}
    </a>
  ) : (
    <Link href={href} className={btnClass({ variant, size, className })}>
      {children}
    </Link>
  );
}

const DOT: Record<string, string> = {
  green: "bg-pos",
  red: "bg-neg",
  amber: "bg-[#c07a14]",
  gray: "bg-[#a9a9a0]",
  accent: "bg-ink",
  blue: "bg-[#5d7385]",
};

export function Status({ tone = "gray", children, className }: { tone?: keyof typeof DOT; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 text-[12px] text-ink-2 whitespace-nowrap", className)}>
      <span className={cx("size-1.5 rounded-full", DOT[tone])} aria-hidden />
      {children}
    </span>
  );
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx("inline-flex items-center h-5 px-1.5 rounded-[3px] border border-line text-[11px] leading-none text-ink-2 bg-card whitespace-nowrap", className)}>{children}</span>;
}

export function Panel({ title, meta, actions, children, className, pad = true }: { title?: ReactNode; meta?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx("bg-card border border-line rounded-[8px] shadow-[0_1px_0_rgba(27,27,24,0.04)] min-w-0", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 min-h-11 border-b border-line">
          <div className="flex items-baseline gap-2 min-w-0">
            {title && <h2 className="text-[13px] font-medium truncate">{title}</h2>}
            {meta && <span className="text-[12px] text-ink-3 truncate">{meta}</span>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx(pad && "p-4")}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
      <div className="min-w-0">
        <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.01em]">{title}</h1>
        {sub && <p className="text-[13px] text-ink-2 mt-1 max-w-[72ch]">{sub}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Empty({ title, body, action }: { title: string; body: ReactNode; action?: ReactNode }) {
  return (
    <div className="py-12 px-6 text-center">
      <p className="text-[14px] font-medium">{title}</p>
      <div className="text-[13px] text-ink-2 mt-1 max-w-[52ch] mx-auto">{body}</div>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "error"; children: ReactNode }) {
  return (
    <div
      className={cx(
        "rounded-[7px] border px-3 py-2 text-[13px]",
        tone === "info" && "border-line bg-raised text-ink-2",
        tone === "warn" && "border-[#ead7bf] bg-warn-soft text-[#6b3d08]",
        tone === "error" && "border-[#efc8c4] bg-neg-soft text-[#7a1712]",
      )}
    >
      {children}
    </div>
  );
}

export function Stat({ label, value, sub, foot }: { label: string; value: ReactNode; sub?: ReactNode; foot?: ReactNode }) {
  return (
    <div className="bg-card border border-line rounded-[8px] p-4 shadow-[0_1px_0_rgba(27,27,24,0.04)] min-w-0">
      <p className="text-[12px] text-ink-3">{label}</p>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-[28px] leading-none font-medium tnum">{value}</span>
        {sub}
      </div>
      {foot && <div className="mt-2">{foot}</div>}
    </div>
  );
}

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={htmlFor} className="text-[12px] font-medium text-ink-2">
        {label}
      </label>
      {children}
      {hint && <p className="text-[12px] text-ink-3">{hint}</p>}
    </div>
  );
}

export const inputClass =
  "h-8 w-full rounded-[6px] border border-line-strong bg-card px-2.5 text-[13px] placeholder:text-ink-3 focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15 transition-[border-color,box-shadow] duration-150";
export const textareaClass =
  "w-full rounded-[6px] border border-line-strong bg-card px-2.5 py-2 text-[13px] leading-[20px] placeholder:text-ink-3 focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15";
export const selectClass = inputClass + " pr-7";

export function Bar({ pct, tone = "neutral" }: { pct: number | null; tone?: "accent" | "neutral" }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-sunken overflow-hidden" aria-hidden>
      <div className={cx("h-full rounded-full", tone === "accent" ? "bg-[#e3bd12]" : "bg-[#b3b3aa]")} style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} />
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="font-mono text-[11px] px-1 h-5 inline-flex items-center rounded-[4px] border border-line bg-raised text-ink-2">{children}</kbd>;
}

// Tabs that are links, so the selected view lives in the URL.
export function Tabs({ items, current }: { items: { href: string; label: string; count?: number }[]; current: string }) {
  return (
    <div className="flex gap-1 border-b border-line mb-6 overflow-x-auto" role="tablist">
      {items.map((t) => {
        const on = t.href === current;
        return (
          <Link
            key={t.href}
            href={t.href}
            role="tab"
            aria-selected={on}
            className={cx("h-9 px-3 -mb-px inline-flex items-center gap-2 text-[13px] border-b-2 whitespace-nowrap transition-colors duration-150", on ? "border-ink text-ink font-medium" : "border-transparent text-ink-2 hover:text-ink")}
          >
            {t.label}
            {t.count ? <span className="font-mono text-[11px] text-ink-3 tnum">{t.count}</span> : null}
          </Link>
        );
      })}
    </div>
  );
}

export function Code({ children, className }: { children: ReactNode; className?: string }) {
  return <code className={cx("font-mono text-[12px] bg-raised px-1.5 py-0.5 rounded-[3px] break-all", className)}>{children}</code>;
}

export function Pre({ children }: { children: ReactNode }) {
  return <pre className="font-mono text-[11px] leading-[16px] bg-raised p-3 rounded-[6px] overflow-x-auto whitespace-pre">{children}</pre>;
}

export function KV({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(120px,max-content)_1fr] gap-x-6 gap-y-2 text-[13px]">
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-ink-3">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
