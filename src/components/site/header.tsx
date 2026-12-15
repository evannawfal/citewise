"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Logo } from "@/components/logo";

const PRODUCT = [
  { href: "/product/tracking", label: "Tracking", note: "What AI answers, and who it names" },
  { href: "/product/research", label: "Research", note: "The pages behind those answers" },
  { href: "/product/actions", label: "Actions", note: "Drafts, fixes and pull requests" },
  { href: "/product/integrations", label: "Integrations", note: "MCP, API, GitHub, Slack and more" },
];

export function SiteHeader() {
  const path = usePathname();
  // The path each menu was opened on: following a link closes it
  const [menuAt, setMenuAt] = useState<string | null>(null);
  const [productAt, setProductAt] = useState<string | null>(null);
  const menu = menuAt === path;
  const product = productAt === path;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!product && !menu) return;
    const close = () => {
      setProductAt(null);
      setMenuAt(null);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    const click = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", click);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("mousedown", click);
    };
  }, [product, menu]);

  const close = () => {
    setProductAt(null);
    setMenuAt(null);
  };
  const link = "inline-flex h-11 items-center px-3 text-[16px] text-ink transition-colors duration-150 hover:text-mark-ink";
  return (
    <header className="sticky top-0 z-30 border-b border-line-strong bg-card">
      <div ref={ref} className="relative mx-auto flex h-[72px] w-[min(1280px,100%-32px)] items-center justify-between gap-3 sm:px-10">
        <Link href="/" aria-label="Vayl home" className="inline-flex h-11 items-center">
          <Logo large />
        </Link>
        <nav aria-label="Site" className="hidden items-center lg:flex">
          <div className="relative">
            <button type="button" aria-expanded={product} aria-controls="product-menu" onClick={() => setProductAt(product ? null : path)} className={`${link} gap-2`}>
              Product
              <svg width="9" height="6" viewBox="0 0 9 6" aria-hidden className={`transition-transform duration-150 ${product ? "rotate-180" : ""}`}>
                <path d="M1 1l3.5 3.5L8 1" fill="none" stroke="currentColor" strokeWidth="1.3" />
              </svg>
            </button>
            {product && (
              <ul id="product-menu" className="absolute left-0 top-[58px] w-[320px] border border-line-strong bg-card p-2 shadow-pop">
                {PRODUCT.map((p) => (
                  <li key={p.href}>
                    <Link href={p.href} onClick={close} className="block rounded-[2px] px-3 py-2.5 hover:bg-raised">
                      <span className="block text-[15px]">{p.label}</span>
                      <span className="block text-[13px] text-ink-3">{p.note}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Link href="/product/integrations#mcp" className={link}>
            MCP and API
          </Link>
          <Link href="/pricing" className={link}>
            Pricing
          </Link>
        </nav>
        <div className="flex items-center gap-2">
          <Link href="/signin" className="hidden h-11 items-center rounded-[2px] border border-line-strong px-5 text-[16px] transition-colors duration-150 hover:bg-raised sm:inline-flex">
            Sign in
          </Link>
          <Link href="/request-access" className="inline-flex h-11 items-center whitespace-nowrap rounded-[2px] bg-accent px-4 text-[16px] text-on-accent transition-colors duration-150 hover:bg-accent-ink sm:px-5">
            Request access
          </Link>
          <button type="button" aria-expanded={menu} aria-controls="site-menu" onClick={() => setMenuAt(menu ? null : path)} className="inline-flex h-11 items-center px-2 text-[16px] lg:hidden">
            {menu ? "Close" : "Menu"}
          </button>
        </div>
        {menu && (
          <nav id="site-menu" aria-label="Site" className="absolute inset-x-0 top-[72px] border border-line-strong bg-card p-2 shadow-pop lg:hidden">
            {[...PRODUCT, { href: "/pricing", label: "Pricing" }, { href: "/signin", label: "Sign in" }].map((p) => (
              <Link key={p.href} href={p.href} onClick={close} className="flex h-12 items-center px-3 text-[17px] hover:bg-raised">
                {p.label}
              </Link>
            ))}
          </nav>
        )}
      </div>
    </header>
  );
}
