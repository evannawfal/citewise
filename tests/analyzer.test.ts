import { describe, expect, it } from "vitest";
import { findMatches, listItems, promptNames, rankCompanies, type Matchable } from "@/lib/analyzer/match";
import { classifySource, domainOf, normalizeUrl } from "@/lib/analyzer/urls";
import { parseRobots, robotsAllows } from "@/lib/research/fetchpage";
import { renderMarkdown } from "@/lib/markdown";
import { sign } from "@/lib/notify";

const companies: Matchable[] = [
  { key: "brand", name: "HubSpot", isBrand: true, terms: ["HubSpot", "hubspot.com"], exclusions: [] },
  { key: "c1", name: "Notion", isBrand: false, terms: ["Notion"], exclusions: ["the notion that"] },
  { key: "c2", name: "Zoho CRM", isBrand: false, terms: ["Zoho CRM", "Zoho"], exclusions: [] },
];

describe("brand matching (F02)", () => {
  it("matches spacing, hyphen and domain variants as one alias", () => {
    const text = "Try HubSpot, Hub Spot, hub-spot or hubspot.com.";
    const m = findMatches(text, companies).filter((x) => x.key === "brand");
    expect(m.map((x) => x.text)).toEqual(["HubSpot", "Hub Spot", "hub-spot", "hubspot.com"]);
  });

  it("only matches whole words", () => {
    expect(findMatches("HubSpotter is unrelated", companies)).toHaveLength(0);
  });

  it("honours exclusion phrases", () => {
    const m = findMatches("Some reject the notion that CRMs help. Notion is a wiki.", companies);
    expect(m.filter((x) => x.key === "c1")).toHaveLength(1);
  });

  it("flags lowercase single words as ambiguous for a model check", () => {
    const m = findMatches("I had a notion to switch", companies);
    expect(m[0]?.ambiguous).toBe(true);
  });

  it("keeps the brand and its competitors in a sentence that names a lookalike", () => {
    const co = (key: string, name: string, isBrand = false): Matchable => ({ key, name, isBrand, terms: [name], exclusions: [] });
    const names = (text: string, lookalike: string, brand = "Vayl") => findMatches(text, [co("brand", brand, true), co("v", "Vaylis"), co("s", "Semrush")], [{ name: lookalike }]).map((x) => x.name);
    expect(names("Compare Semrush, Vaylis and Vayl.", "Vaylis")).toEqual(["Semrush", "Vaylis", "Vayl"]);
    expect(names("Semrush and Mercury Insurance are unrelated.", "Mercury Insurance", "Mercury")).toEqual(["Semrush"]);
  });

  it("ignores products named in notConfusedWith context", () => {
    const m = findMatches("HubSpot Coffee (hubspotcoffee.example) sells beans.", companies, [{ name: "HubSpot Coffee", domain: "hubspotcoffee.example" }]);
    expect(m.filter((x) => x.isBrand)).toHaveLength(0);
  });
});

describe("ranked lists", () => {
  const text = "Options:\n\n1. **Zoho CRM**: cheap.\n2. **HubSpot**: free tier.\n3. Notion: flexible.\n\nPick HubSpot if unsure.";
  it("finds list items", () => {
    expect(listItems(text).map((i) => i.index)).toEqual([1, 2, 3]);
  });
  it("ranks the company leading each item", () => {
    const ranks = rankCompanies(text, findMatches(text, companies));
    expect(ranks.get("c2")).toBe(1);
    expect(ranks.get("brand")).toBe(2);
    expect(ranks.get("c1")).toBe(3);
  });
});

describe("scored prompts", () => {
  it("treats prompts that name a tracked company as unscored", () => {
    expect(promptNames("HubSpot vs Zoho CRM for agencies", companies)?.isBrand).toBe(true);
    expect(promptNames("best crm for a 5 person agency", companies)).toBeNull();
  });
});

describe("citations (F20)", () => {
  it("normalizes only for grouping", () => {
    expect(normalizeUrl("https://www.G2.com/products/x/?utm_source=openai&page=2#top")).toBe("https://g2.com/products/x?page=2");
  });
  it("reduces URLs to the registrable domain", () => {
    expect(domainOf("https://blog.example.co.uk/post")).toBe("example.co.uk");
  });
  it("labels owned, competitor, review and community sources", () => {
    const ctx = { ownedDomain: "hubspot.com", competitorDomains: new Map([["zoho.com", "c2"]]) };
    expect(classifySource("https://knowledge.hubspot.com/a", ctx).type).toBe("owned");
    expect(classifySource("https://www.zoho.com/crm", ctx)).toEqual({ type: "competitor", competitorId: "c2" });
    expect(classifySource("https://www.g2.com/categories/crm", ctx).type).toBe("review");
    expect(classifySource("https://www.reddit.com/r/crm/comments/1", ctx).type).toBe("community");
  });
});

describe("robots.txt", () => {
  const r = parseRobots("User-agent: GPTBot\nDisallow: /docs\n\nUser-agent: *\nAllow: /\nDisallow: /admin", 200);
  it("applies the most specific group and rule", () => {
    expect(robotsAllows(r, "GPTBot", "/docs/setup")).toBe(false);
    expect(robotsAllows(r, "GPTBot", "/pricing")).toBe(true);
    expect(robotsAllows(r, "OAI-SearchBot", "/admin/x")).toBe(false);
    expect(robotsAllows(r, "OAI-SearchBot", "/docs")).toBe(true);
  });
  it("allows everything when robots.txt is missing", () => {
    expect(robotsAllows(parseRobots("", 404), "GPTBot", "/")).toBe(true);
  });
});

describe("markdown rendering", () => {
  it("escapes HTML from model output", () => {
    const html = renderMarkdown('Hi <script>alert(1)</script> and [x](javascript:alert(1))');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('href="javascript');
  });
  it("highlights verify markers", () => {
    expect(renderMarkdown("Costs $12 [VERIFY: current price]")).toContain('class="verify"');
  });
});

describe("webhook signatures", () => {
  it("signs timestamp.body with HMAC-SHA256", () => {
    expect(sign("whsec_test", 1700000000, '{"a":1}')).toMatch(/^v1=[a-f0-9]{64}$/);
    expect(sign("whsec_test", 1700000000, '{"a":1}')).toBe(sign("whsec_test", 1700000000, '{"a":1}'));
  });
});

import { priceFor, tokenCost } from "@/lib/pricing";

describe("pricing", () => {
  it("matches dated model ids to the longest known prefix", () => {
    expect(priceFor("gpt-5.5-2026-04-23")?.out).toBe(30);
    expect(priceFor("gpt-5.4-mini-2026-03-17")?.in).toBe(0.75);
    expect(priceFor("some-unknown-model")).toBeNull();
  });
  it("bills cached input at the cached rate", () => {
    expect(tokenCost("gpt-5.5", { input: 1_000_000, cachedInput: 1_000_000, output: 0 })).toBeCloseTo(0.5);
    expect(tokenCost("gpt-5.5", { input: 8681, output: 515 })).toBeCloseTo(0.0589, 3);
  });
});
