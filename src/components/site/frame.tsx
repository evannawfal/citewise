import Link from "next/link";
import type { ReactNode } from "react";

const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

// One band of the page: grid in the gutters, content in the dashed frame.
export function Band({ children, className, id, tone }: { children: ReactNode; className?: string; id?: string; tone?: "raised" }) {
  return (
    <section id={id} className="site-gutter scroll-mt-20">
      <div className={cx("site-frame site-corner site-rule", tone === "raised" ? "bg-raised" : "bg-page", className)}>{children}</div>
    </section>
  );
}

export function SiteLink({ href, children, variant = "primary", className }: { href: string; children: ReactNode; variant?: "primary" | "secondary"; className?: string }) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex h-11 items-center justify-center rounded-[2px] px-5 text-[16px] whitespace-nowrap transition-[background-color,border-color,transform] duration-150 active:scale-[0.98]",
        variant === "primary" ? "bg-accent text-on-accent hover:bg-accent-ink" : "border border-line-strong text-ink hover:bg-raised",
        className,
      )}
    >
      {children}
    </Link>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-11 items-center font-mono text-[14px] text-ink underline decoration-line-strong underline-offset-[6px] transition-colors duration-150 hover:decoration-mark-strong">
      {children}
    </Link>
  );
}

// Section opener: what the section covers, a large heading, a lead and a link.
export function Opener({ label, title, lead, link, marked, as: H = "h2" }: { label?: string; title: string; lead?: ReactNode; link?: { href: string; text: string }; marked?: boolean; as?: "h1" | "h2" }) {
  return (
    <div className="px-5 pb-10 pt-20 sm:px-10 sm:pt-28">
      {label && <p className={cx("mb-3 font-mono text-[15px]", marked ? "text-mark-ink" : "text-ink-2")}>{label}</p>}
      <H className={cx("max-w-[22ch] text-balance text-[34px] font-medium leading-[1.06] tracking-[-0.035em] sm:text-[46px]", marked && "text-mark-ink")}>{title}</H>
      {lead && <p className="mt-4 max-w-[56ch] text-[18px] leading-[28px] text-ink-2">{lead}</p>}
      {link && (
        <div className="mt-2">
          <TextLink href={link.href}>{link.text}</TextLink>
        </div>
      )}
    </div>
  );
}

// A statement and its explanation, set as one run of text.
export function Say({ title, children, size = "md" }: { title: string; children: ReactNode; size?: "md" | "lg" }) {
  return (
    <div className={size === "lg" ? "text-[22px] leading-[30px] tracking-[-0.02em] sm:text-[24px] sm:leading-[32px]" : "text-[18px] leading-[26px] tracking-[-0.01em]"}>
      <h3 className="font-medium text-ink">{title}</h3>
      <p className="text-ink-2">{children}</p>
    </div>
  );
}

export function Cells({ children, cols }: { children: ReactNode; cols: 2 | 3 }) {
  return <div className={cx("site-rule grid divide-y divide-dashed divide-line-strong lg:divide-x lg:divide-y-0", cols === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2")}>{children}</div>;
}

export function Cell({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("min-w-0 px-5 py-10 sm:px-10", className)}>{children}</div>;
}

export function Closing({ title = "Find out what AI tells your buyers" }: { title?: string }) {
  return (
    <Band>
      <div className="grid gap-8 px-5 py-20 sm:px-10 sm:py-28 lg:grid-cols-[1.4fr_1fr] lg:items-end">
        <h2 className="max-w-[16ch] text-balance text-[40px] font-medium leading-[1.04] tracking-[-0.04em] sm:text-[60px]">{title}</h2>
        <div className="lg:justify-self-end">
          <p className="max-w-[36ch] text-[18px] leading-[26px] text-ink-2">Accounts open by request. Tell us your website and we will review it.</p>
          <SiteLink href="/request-access" className="mt-5">
            Request access
          </SiteLink>
        </div>
      </div>
    </Band>
  );
}

export function Faq({ items }: { items: { q: string; a: ReactNode }[] }) {
  return (
    <div className="faq site-rule px-5 pb-16 sm:px-10">
      {items.map((x) => (
        <details key={x.q} className="border-b border-line">
          <summary className="flex min-h-16 items-center justify-between gap-6 py-4 text-[18px] leading-[26px]">
            {x.q}
            <span aria-hidden className="faq-sign font-mono text-[20px] text-ink-3">
              +
            </span>
          </summary>
          <div className="max-w-[68ch] pb-6 text-[16px] leading-[25px] text-ink-2">{x.a}</div>
        </details>
      ))}
    </div>
  );
}
