import * as cheerio from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Compare from "@/app/(site)/compare/page";
import Guides from "@/app/(site)/guides/page";
import sitemap from "@/app/sitemap";
import { ArticlePage } from "@/components/site/article";
import { SiteFooter } from "@/components/site/footer";
import { ARTICLES, STANDALONE } from "@/content";
import { pathOf, urlOf } from "@/content/paths";
import { articleMetadata } from "@/content/seo";
import type { Article } from "@/content/types";

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const render = (a: Article) => cheerio.load(renderToStaticMarkup(createElement(ArticlePage, { article: a })));
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const hrefs = ($: cheerio.CheerioAPI) => $("a").map((_, x) => $(x).attr("href")!).get();
const PATHS = new Set(sitemap().map((x) => new URL(x.url).pathname));

describe("public articles", () => {
  it("have a title, heading, description and address nothing else uses", () => {
    for (const key of ["title", "h1", "description"] as const) {
      const all = ARTICLES.map((a) => a[key]);
      expect(new Set(all).size, key).toBe(all.length);
    }
    expect(new Set(ARTICLES.map(pathOf)).size).toBe(ARTICLES.length);
  });

  it("are all listed on an index page that the footer links to", () => {
    const listed = [Guides, Compare].flatMap((P) => hrefs(cheerio.load(renderToStaticMarkup(createElement(P)))));
    for (const path of [...ARTICLES.map(pathOf), ...STANDALONE.map((x) => x.href)]) expect(listed, path).toContain(path);
    const footer = renderToStaticMarkup(createElement(SiteFooter));
    for (const path of ["/guides", "/compare"]) expect(footer).toContain(`href="${path}"`);
  });

  for (const a of ARTICLES) {
    describe(pathOf(a), () => {
      const $ = render(a);
      const data = JSON.parse($('script[type="application/ld+json"]').text());
      $("script").remove();
      const text = squash($.text());

      it("answers the question in the first 40 to 60 words", () => {
        expect($("h1")).toHaveLength(1);
        expect($("[data-answer]").text()).toBe(a.answer);
        expect(words(a.answer)).toBeGreaterThanOrEqual(40);
        expect(words(a.answer)).toBeLessThanOrEqual(60);
      });

      it("keeps sentences under 38 words", () => {
        $("p, li, td, figcaption, dd").each((_, el) => {
          if ($(el).find("p, li").length) return;
          for (const s of squash($(el).text()).split(/(?<=[.!?])\s+/)) expect(words(s), s).toBeLessThan(38);
        });
      });

      it("is a full article without placeholders", () => {
        const body = words($(".article, .faq").text());
        expect(body).toBeGreaterThan(700);
        // Tables count too, so the ceiling sits above the 1,200 words of prose
        expect(body).toBeLessThan(1500);
        expect(text).not.toMatch(/TODO|VERIFY|lorem|undefined|NaN|\[object/i);
        expect(text).not.toContain("\u2014");
      });

      it("does not describe how answers are collected", () => {
        expect(text).not.toMatch(/bright ?data|dataforseo/i);
        expect(text).not.toMatch(/official API/i);
      });

      it("says who published it and when, with primary sources", () => {
        expect(text).toContain("Published by Vayl");
        expect($("time").attr("datetime")).toBe(a.updated);
        const listed = new Set(a.sources.map((x) => x.href));
        // A link out of the site is a source, so it must be in the list too
        for (const h of hrefs($).filter((x) => x.startsWith("http"))) expect(listed.has(h), h).toBe(true);
      });

      it("links to pages that exist and ends with one request for access", () => {
        for (const h of hrefs($).filter((x) => x.startsWith("/"))) expect(PATHS.has(h), h).toBe(true);
        expect(a.related.length).toBeGreaterThanOrEqual(2);
        expect(a.related.length).toBeLessThanOrEqual(4);
        expect(hrefs($).filter((x) => x === "/request-access")).toHaveLength(1);
      });

      it("has metadata and structured data that match the page", () => {
        expect(a.title.length).toBeLessThanOrEqual(53);
        expect(a.description.length).toBeGreaterThan(100);
        expect(a.description.length).toBeLessThanOrEqual(160);
        const meta = articleMetadata(a);
        expect(meta.alternates?.canonical).toBe(pathOf(a));
        expect(meta.openGraph).toMatchObject({ type: "article", title: a.title, url: pathOf(a) });

        const [article, crumbs, faq] = data["@graph"];
        expect(article.headline).toBe(squash($("h1").text()));
        expect(article.mainEntityOfPage).toBe(urlOf(a));
        expect(crumbs.itemListElement.map((x: { name: string }) => x.name).slice(0, 2)).toEqual($("nav li:not([aria-hidden])").map((_, x) => $(x).text()).get());
        for (const q of faq?.mainEntity ?? []) {
          expect(text).toContain(q.name);
          expect(text).toContain(q.acceptedAnswer.text);
        }
        expect(JSON.stringify(data)).not.toMatch(/aggregateRating|"Review"/i);
      });
    });
  }
});
