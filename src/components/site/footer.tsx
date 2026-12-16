import Link from "next/link";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

const COLS = [
  { title: "Product", links: [["Tracking", "/product/tracking"], ["Research", "/product/research"], ["Actions", "/product/actions"], ["Integrations", "/product/integrations"], ["Pricing", "/pricing"]] },
  { title: "Resources", links: [["Guides", "/guides"], ["Comparisons", "/compare"], ["What tracking costs", "/guides/ai-visibility-pricing"]] },
  { title: "Developers", links: [["MCP and API", "/product/integrations#mcp"], ["OpenAPI file", "/api/v1/openapi.json"]] },
  { title: "Account", links: [["Request access", "/request-access"], ["Sign in", "/signin"]] },
];

// Rows of covered text with one uncovered word in each. Widths are fixed so
// the server and browser draw the same thing.
const ROWS = [
  [9, 14, 6, 11, 17, 8, 12, 5, 13],
  [13, 7, 16, 9, 5, 14, 10, 18, 4],
  [6, 12, 10, 15, 8, 11, 7, 13, 14],
  [15, 5, 13, 7, 12, 16, 9, 6, 11],
];
const MARKED = [4, 2, 7, 5];

export function SiteFooter() {
  return (
    <footer className="site-gutter">
      <div className="site-frame site-corner site-rule bg-page">
        <div className="grid gap-12 px-5 py-16 sm:px-10 lg:grid-cols-[1.2fr_2fr]">
          <Logo large className="self-start" />
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-4">
            {COLS.map((c) => (
              <div key={c.title}>
                <p className="font-mono text-[13px] text-ink-3">{c.title}</p>
                <ul className="mt-2">
                  {c.links.map(([label, href]) => (
                    <li key={label}>
                      <Link href={href} prefetch={href.startsWith("/api") ? false : undefined} className="inline-flex min-h-11 items-center text-[15px] text-ink-2 hover:text-ink sm:min-h-9">
                        {label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <div aria-hidden className="grid gap-3 px-5 pb-10 sm:px-10">
          {ROWS.map((r, i) => (
            <div key={i} className="flex gap-2">
              {r.map((w, j) => (
                <span key={j} className={`h-3 rounded-[1px] ${j === MARKED[i] ? "bg-mark" : "bg-raised"}`} style={{ flex: `${w} 0 0` }} />
              ))}
            </div>
          ))}
        </div>
        <div className="site-rule flex flex-wrap items-center justify-between gap-4 px-5 py-4 font-mono text-[13px] text-ink-2 sm:px-10">
          <span>© 2026 Vayl</span>
          <div className="flex items-center gap-5">
            <Link href="/privacy" className="inline-flex h-11 items-center hover:text-ink">
              Privacy
            </Link>
            <Link href="/terms" className="inline-flex h-11 items-center hover:text-ink">
              Terms
            </Link>
            <ThemeToggle className="h-11 border border-line-strong px-3 hover:bg-raised" />
          </div>
        </div>
      </div>
    </footer>
  );
}
