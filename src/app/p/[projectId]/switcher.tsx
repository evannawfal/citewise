"use client";

import Link from "next/link";
import { useState, useRef, useEffect } from "react";
import { ChevronsUpDown, Plus } from "lucide-react";

type P = { id: string; name: string; domain: string; isDemo?: boolean };

export function ProjectSwitcher({ current, projects }: { current: P; projects: P[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, []);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-2 h-10 px-2 rounded-[6px] border border-line bg-card hover:bg-raised text-left transition-colors"
      >
        <span className="size-6 rounded-[4px] bg-raised border border-line grid place-items-center text-[11px] font-medium shrink-0">{current.name.slice(0, 1).toUpperCase()}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium truncate leading-4">{current.name}</span>
          <span className="block text-[11px] text-ink-3 truncate leading-4">{current.domain}</span>
        </span>
        <ChevronsUpDown className="size-3.5 text-ink-3" strokeWidth={1.5} />
      </button>
      {open && (
        <div role="listbox" className="absolute left-0 right-0 top-11 z-20 bg-card border border-line rounded-[7px] shadow-[0_8px_24px_rgba(27,27,24,0.10)] p-1 origin-top">
          {projects.map((p) => (
            <Link key={p.id} href={`/p/${p.id}`} onClick={() => setOpen(false)} className={`flex items-center justify-between gap-2 px-2 h-8 rounded-[4px] text-[13px] hover:bg-raised ${p.id === current.id ? "font-medium" : "text-ink-2"}`}>
              <span className="truncate">{p.name}</span>
              {p.isDemo && <span className="text-[11px] text-ink-3">Sample</span>}
            </Link>
          ))}
          <Link href="/onboarding" onClick={() => setOpen(false)} className="flex items-center gap-2 px-2 h-8 rounded-[4px] text-[13px] text-ink-2 hover:bg-raised border-t border-line mt-1">
            <Plus className="size-3.5" strokeWidth={1.5} /> New project
          </Link>
        </div>
      )}
    </div>
  );
}
