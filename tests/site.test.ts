import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { HomePage } from "@/components/site/home";
import { StructuredData } from "@/components/site/structured-data";
import { gateExempt } from "@/lib/gate";

describe("the public site for crawlers", () => {
  it("describes the product with the price the homepage shows before any script runs", () => {
    const html = renderToStaticMarkup(createElement(Fragment, null, createElement(StructuredData), createElement(HomePage)));
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
    expect(data["@graph"].map((x: { "@type": string }) => x["@type"])).toEqual(["Organization", "WebSite", "SoftwareApplication"]);
    const { offers } = data["@graph"][2];
    const text = html.replace(/<script.*?<\/script>/g, "").replace(/<[^>]+>/g, " ");
    expect(text).toContain(`US$${offers.price} `);
    expect(text).toContain("See what AI says about you");
    expect(JSON.stringify(data)).not.toMatch(/aggregateRating|review/i);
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
