// A line of text on an ink tile, with a highlighter pass under it: what the
// product does to an AI answer. Three shapes; reads at 16px.
export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
        <rect x="0.5" y="0.5" width="17" height="17" rx="3" fill="#1b1b18" />
        <rect x="3.5" y="4.5" width="7" height="2" rx="1" fill="#ffffff" />
        <rect x="3.5" y="9" width="11" height="4.5" rx="1" fill="#f7d94c" />
      </svg>
      <span className="text-[15px] font-semibold leading-none tracking-[-0.01em]">Citewise</span>
    </span>
  );
}
