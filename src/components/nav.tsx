"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  MessageSquareText,
  Users,
  FileText,
  Link2,
  Globe,
  ShieldAlert,
  ListChecks,
  PenLine,
  MessagesSquare,
  History,
  Settings,
  Plug,
} from "lucide-react";

const GROUPS = [
  {
    label: "Measure",
    items: [
      { href: "", label: "Overview", icon: LayoutDashboard },
      { href: "/prompts", label: "Prompts", icon: MessageSquareText },
      { href: "/competitors", label: "Competitors", icon: Users },
      { href: "/answers", label: "Answers", icon: FileText },
      { href: "/sources", label: "Sources", icon: Link2 },
      { href: "/pages", label: "Pages", icon: Globe },
      { href: "/accuracy", label: "Accuracy", icon: ShieldAlert },
    ],
  },
  {
    label: "Act",
    items: [
      { href: "/plan", label: "Plan", icon: ListChecks },
      { href: "/content", label: "Content", icon: PenLine },
      { href: "/ask", label: "Ask", icon: MessagesSquare },
    ],
  },
  {
    label: "Project",
    items: [
      { href: "/runs", label: "Scans", icon: History },
      { href: "/integrations", label: "Integrations", icon: Plug },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

export function Nav({ projectId, counts }: { projectId: string; counts: Record<string, number> }) {
  const path = usePathname();
  const base = `/p/${projectId}`;
  return (
    <nav className="flex flex-col gap-6" aria-label="Project">
      {GROUPS.map((g) => (
        <div key={g.label}>
          <p className="px-2 mb-2 text-[12px] text-ink-3">{g.label}</p>
          <ul className="flex flex-col gap-0.5">
            {g.items.map((it) => {
              const href = base + it.href;
              const active = it.href === "" ? path === base : path.startsWith(href);
              const Icon = it.icon;
              const count = counts[it.href];
              return (
                <li key={it.href}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-2.5 h-8 px-2 rounded-[8px] text-[13px] transition-colors duration-150 ${
                      active ? "bg-card border border-line shadow-[0_1px_2px_rgba(0,0,0,0.04)] text-ink font-medium" : "text-ink-2 hover:bg-raised hover:text-ink border border-transparent"
                    }`}
                  >
                    <Icon className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
                    <span className="truncate">{it.label}</span>
                    {count ? <span className="ml-auto font-mono text-[11px] text-ink-3 tnum">{count}</span> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

// Small screens: one scrollable row of the same links under the header.
export function MobileNav({ projectId }: { projectId: string }) {
  const path = usePathname();
  const base = `/p/${projectId}`;
  return (
    <nav aria-label="Project" className="lg:hidden border-b border-line bg-card overflow-x-auto">
      <ul className="flex gap-1 px-4 py-2 w-max">
        {GROUPS.flatMap((g) => g.items).map((it) => {
          const href = base + it.href;
          const active = it.href === "" ? path === base : path.startsWith(href);
          return (
            <li key={it.href}>
              <Link href={href} aria-current={active ? "page" : undefined} className={`h-8 px-2.5 rounded-[8px] text-[13px] inline-flex items-center whitespace-nowrap ${active ? "bg-raised text-ink font-medium" : "text-ink-2"}`}>
                {it.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
