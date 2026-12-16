import Link from "next/link";
import type { ReactNode } from "react";
import { KIND_LABEL, articleData } from "@/content/seo";
import type { Article } from "@/content/types";
import { CHECKED } from "@/content/vendors";
import { Band, Cell, Cells, Closing, Faq } from "./frame";
import { JsonLd } from "./json-ld";

const LINK = "underline decoration-line-strong underline-offset-[5px] transition-colors duration-150 hover:decoration-mark-strong";

const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

// Section title beside its text on wide screens, above it on small ones
function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="site-rule grid gap-x-10 gap-y-5 px-5 py-12 sm:px-10 sm:py-16 lg:grid-cols-[1fr_2.2fr]">
      <h2 className="max-w-[24ch] text-balance text-[24px] font-medium leading-[30px] tracking-[-0.025em] sm:text-[26px] sm:leading-[32px]">{title}</h2>
      <div className="article min-w-0">{children}</div>
    </section>
  );
}

export function ArticlePage({ article: a }: { article: Article }) {
  return (
    <>
      <JsonLd data={articleData(a)} />
      <Band>
        <header className="px-5 pb-12 pt-10 sm:px-10 sm:pb-16 sm:pt-14">
          <nav aria-label="Breadcrumb" className="font-mono text-[14px] text-ink-3">
            <ol className="flex gap-2">
              <li>
                <Link href="/" className="inline-flex min-h-11 items-center hover:text-ink">
                  Home
                </Link>
              </li>
              <li aria-hidden className="inline-flex items-center">/</li>
              <li>
                <Link href={`/${a.kind}`} className="inline-flex min-h-11 items-center hover:text-ink">
                  {KIND_LABEL[a.kind]}
                </Link>
              </li>
            </ol>
          </nav>
          <h1 className="mt-6 max-w-[24ch] text-balance text-[34px] font-medium leading-[1.06] tracking-[-0.035em] sm:text-[46px]">{a.h1}</h1>
          <p data-answer className="mt-6 max-w-[62ch] text-[19px] leading-[30px] text-ink">
            {a.answer}
          </p>
          <p className="mt-6 text-[14px] leading-[21px] text-ink-3">
            Published by Vayl. Last updated <time dateTime={a.updated}>{longDate(a.updated)}</time>.
          </p>
        </header>
        {a.kind === "compare" && (
          <Cells cols={2}>
            {([["Vayl", a.verdict.vayl], [a.rival, a.verdict.rival]] as const).map(([name, reasons]) => (
              <Cell key={name}>
                <h2 className={`text-[20px] font-medium leading-[26px] tracking-[-0.02em] ${name === "Vayl" ? "text-mark-ink" : ""}`}>Choose {name} if</h2>
                <ul className="article mt-3">
                  {reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </Cell>
            ))}
          </Cells>
        )}
        {a.sections.map((s) => (
          <Row key={s.title} title={s.title}>
            {s.body}
          </Row>
        ))}
        {a.faq && (
          <section>
            <h2 className="site-rule px-5 pb-4 pt-12 text-[24px] font-medium leading-[30px] tracking-[-0.025em] sm:px-10 sm:pt-16 sm:text-[26px] sm:leading-[32px]">Short answers</h2>
            <Faq items={a.faq} />
          </section>
        )}
        <Cells cols={2}>
          <Cell>
            <h2 className="text-[16px] font-medium">Related pages</h2>
            <ul className="mt-2 text-[16px] leading-[24px]">
              {a.related.map((l) => (
                <li key={l.href} className="py-2">
                  <Link href={l.href} className={LINK}>
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </Cell>
          <Cell>
            <h2 className="text-[16px] font-medium">Sources</h2>
            <p className="mt-2 text-[14px] leading-[21px] text-ink-3">Company pages we read on {CHECKED}. Prices and features change, so check them before you buy.</p>
            <ul className="mt-2 text-[15px] leading-[22px]">
              {a.sources.map((l) => (
                <li key={l.href} className="py-1.5">
                  <a href={l.href} className={LINK}>
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </Cell>
        </Cells>
      </Band>
      <Closing title={a.closing} />
    </>
  );
}

export function ArticleIndex({ title, lead, groups }: { title: string; lead: string; groups: { name?: string; items: { href: string; h1: string; blurb: string }[] }[] }) {
  return (
    <>
      <Band>
        <div className="px-5 pb-12 pt-16 sm:px-10 sm:pb-16 sm:pt-24">
          <h1 className="max-w-[20ch] text-balance text-[34px] font-medium leading-[1.06] tracking-[-0.035em] sm:text-[46px]">{title}</h1>
          <p className="mt-4 max-w-[56ch] text-[18px] leading-[28px] text-ink-2">{lead}</p>
        </div>
        {groups
          .filter((g) => g.items.length)
          .map((g, i) => (
            <section key={g.name ?? i} className={`site-rule grid gap-x-10 gap-y-3 px-5 py-10 sm:px-10 sm:py-12 ${g.name ? "lg:grid-cols-[1fr_2.2fr]" : ""}`}>
              {g.name && <h2 className="text-[22px] font-medium leading-[28px] tracking-[-0.02em]">{g.name}</h2>}
              <ul>
                {g.items.map((x) => (
                  <li key={x.href} className="border-b border-line first:-mt-4 last:border-b-0">
                    <Link href={x.href} className="group block py-4">
                      <span className="text-[18px] leading-[26px] underline decoration-line-strong underline-offset-[5px] transition-colors duration-150 group-hover:decoration-mark-strong">{x.h1}</span>
                      <span className="mt-1 block max-w-[64ch] text-[16px] leading-[24px] text-ink-2">{x.blurb}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </Band>
      <Closing />
    </>
  );
}
