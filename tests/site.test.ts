import * as cheerio from "cheerio";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AiVisibilityPricing from "@/app/(site)/guides/ai-visibility-pricing/page";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { HomePage } from "@/components/site/home";
import { StructuredData } from "@/components/site/structured-data";
import { gateExempt } from "@/lib/gate";

describe("the public site for crawlers", () => {
  it("describes the product with the price the homepage shows before any script runs", () => {
    const $ = cheerio.load(renderToStaticMarkup(createElement(Fragment, null, createElement(StructuredData), createElement(HomePage))));
    const data = JSON.parse($('script[type="application/ld+json"]').text());
    expect(data["@graph"].map((x: { "@type": string }) => x["@type"])).toEqual(["Organization", "WebSite", "SoftwareApplication"]);
    const { offers } = data["@graph"][2];
    $("script").remove();
    const text = $.text();
    expect(text).toContain(`US$${offers.price}a month`);
    expect(text).toContain("See what AI says about you");
    expect(JSON.stringify(data)).not.toMatch(/aggregateRating|review/i);
  });

  it("quotes the price without Claude as the entry price in the pricing guide", () => {
    const $ = cheerio.load(renderToStaticMarkup(createElement(AiVisibilityPricing)));
    const row = $("table").eq(1).find("tbody tr").first().children().map((_, c) => $(c).text()).get();
    expect(row).toEqual(["Weekly", "about 1,286", "US$131", "US$136"]);
    expect($("h1")).toHaveLength(1);
  });

  it("lists only pages that crawlers may read and visitors can open", () => {
    const rules = robots().rules as { disallow: string[] };
    for (const { url } of sitemap()) {
      const path = new URL(url).pathname;
      expect(gateExempt(path), path).toBe(true);
      expect(rules.disallow.some((d) => path.startsWith(d)), path).toBe(false);
    }
    for (const path of ["/p/x/runs", "/admin/access", "/onboarding", "/api/v1/projects"]) expect(rules.disallow.some((d) => path.startsWith(d)), path).toBe(true);
  });
});
