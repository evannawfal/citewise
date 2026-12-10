"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Grouped by the job, not by table. Plan sits right after Overview because it
// is the page that says what to do next; the rest of Act is where the work
// gets done. Text only: the list is long and dense, and the labels are short
// enough to scan without icons.
const GROUPS = [
  {
    label: null,
    items: [{ href: "/chat", label: "Chat" }],
  },
  {
    label: "Measure",
    items: [
      { href: "", label: "Overview" },
      { href: "/plan", label: "Plan" },
      { href: "/prompts", label: "Prompts" },
      { href: "/competitors", label: "Competitors" },
      { href: "/answers", label: "Answers" },
      { href: "/sources", label: "Sources" },
      { href: "/pages", label: "Pages" },
      { href: "/accuracy", label: "Accuracy" },
      { href: "/search", label: "Search Console" },
    ],
  },
  {
    label: "Act",
    items: [
      { href: "/research", label: "Research" },
      { href: "/content", label: "Content" },
      { href: "/workflows", label: "Workflows" },
    ],
  },
  {
    label: "Reach",
    items: [
      { href: "/outreach", label: "Outreach" },
      { href: "/social", label: "Social" },
    ],
  },
  {
    label: "Project",
    items: [
      { href: "/runs", label: "Scans" },
      { href: "/integrations", label: "Integrations" },
      { href: "/settings", label: "Settings" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { href: "/team", label: "Team" },
      { href: "/billing", label: "Billing and usage" },
      { href: "/notifications", label: "Notifications" },
      { href: "/developer", label: "Developer" },
    ],
  },
];

const isActive = (path: string, base: string, href: string) => (href === "" ? path === base : path === base + href || path.startsWith(base + href + "/"));

export function Nav({ projectId, counts }: { projectId: string; counts: Record<string, number> }) {
  const path = usePathname();
  const base = `/p/${projectId}`;
  return (
    <nav className="flex flex-col gap-5" aria-label="Project">
      {GROUPS.map((g, gi) => (
        <div key={g.label ?? gi}>
          {g.label && <p className="px-2 mb-1 text-[12px] text-ink-3">{g.label}</p>}
          <ul className="flex flex-col gap-px">
            {g.items.map((it) => {
              const href = base + it.href;
              const active = isActive(path, base, it.href);
              const count = counts[it.href];
              return (
                <li key={it.href}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={`flex items-center h-[30px] px-2 rounded-[5px] text-[13px] transition-colors duration-150 ${active ? "text-ink font-medium" : "text-ink-2 hover:bg-[#e6e6e0] hover:text-ink"}`}
                  >
                    <span className="truncate">
                      <span className={active ? "hl" : undefined}>{it.label}</span>
                    </span>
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
          const active = isActive(path, base, it.href);
          return (
            <li key={it.href}>
              <Link href={base + it.href} aria-current={active ? "page" : undefined} className={`h-8 px-2.5 rounded-[6px] text-[13px] inline-flex items-center whitespace-nowrap ${active ? "bg-raised text-ink font-medium" : "text-ink-2"}`}>
                {it.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
