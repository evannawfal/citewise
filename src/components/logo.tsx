// A footnote mark: a superscript bracket beside a dot. Flat, one color.
export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
        <rect x="1" y="1" width="16" height="16" rx="4" fill="#171717" />
        <path d="M7 5H5.5v8H7" stroke="#fff" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="11" cy="11.5" r="1.6" fill="#7fc3a3" />
      </svg>
      <span className="text-[15px] font-medium leading-none">Citewise</span>
    </span>
  );
}
