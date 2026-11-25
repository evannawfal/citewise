import Link from "next/link";
import { cx } from "./ui";

// Filters live in the URL so a view survives reload and can be shared.
export function FilterBar({
  base,
  params,
  groups,
}: {
  base: string;
  params: Record<string, string | undefined>;
  groups: { key: string; label: string; options: { value: string; label: string }[]; allLabel?: string; defaultValue?: string }[];
}) {
  const href = (key: string, value: string | null) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v && k !== key && k !== "ok" && k !== "notice") q.set(k, v);
    if (value) q.set(key, value);
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  const active = groups.filter((g) => params[g.key] && g.allLabel);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-6">
      {groups.map((g) => (
        <div key={g.key} className="flex flex-wrap items-center gap-1" role="group" aria-label={g.label}>
          {g.allLabel && (
            <Link href={href(g.key, null)} className={cx("h-7 px-2.5 rounded-[7px] text-[12px] inline-flex items-center border whitespace-nowrap", !params[g.key] ? "bg-card border-line-strong text-ink font-medium" : "border-transparent text-ink-2 hover:bg-raised")}>
              {g.allLabel}
            </Link>
          )}
          {g.options.map((o) => {
            const on = params[g.key] === o.value || (!params[g.key] && o.value === g.defaultValue);
            return (
              <Link key={o.value} href={href(g.key, o.value)} className={cx("h-7 px-2.5 rounded-[7px] text-[12px] inline-flex items-center border whitespace-nowrap", on ? "bg-card border-line-strong text-ink font-medium" : "border-transparent text-ink-2 hover:bg-raised")}>
                {o.label}
              </Link>
            );
          })}
        </div>
      ))}
      {active.length > 0 && (
        <Link href={href("__none", null).replace(/\?.*$/, "") + (params.range ? `?range=${params.range}` : "")} className="text-[12px] text-ink-3 hover:text-ink underline underline-offset-2">
          Clear filters
        </Link>
      )}
    </div>
  );
}
