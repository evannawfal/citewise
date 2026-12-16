import { BRAND } from "@/lib/brand";

// A sheet with one corner lifted and the highlighter showing underneath.
export function Mark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden className="shrink-0">
      <path d="M1 1h16v8l-8 8H1z" fill="currentColor" />
      <path d="M17 9v8H9z" fill="var(--color-mark)" stroke="var(--color-mark-strong)" strokeWidth="0.5" />
    </svg>
  );
}

export function Logo({ className = "", large = false }: { className?: string; large?: boolean }) {
  return (
    <span className={`inline-flex items-center ${large ? "gap-2.5" : "gap-2"} text-ink ${className}`}>
      <Mark size={large ? 24 : 18} />
      <span className={`font-semibold leading-none ${large ? "text-[25px] tracking-[-0.035em]" : "text-[16px] tracking-[-0.015em]"}`}>{BRAND.name}</span>
    </span>
  );
}
