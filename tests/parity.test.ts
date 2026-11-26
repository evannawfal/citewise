import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/lib/csv";
import { lintArticle, articleJsonLd, needsReview } from "@/lib/content/lint";
import { deliveryTime } from "@/lib/notify";
import { dailyCapacity } from "@/lib/outreach/campaigns";
import { inWindow, nextInWindow, localParts } from "@/lib/time";
import { similarity } from "@/lib/services/suggestions";
import { mapHeaders } from "@/lib/outreach/contacts";
import { nextRunAt } from "@/lib/workflows";
import { matchOp } from "@/lib/api/ops";
import { opportunityState } from "@/lib/content/opportunities";
import { verifySlack } from "@/lib/channels";
import { looksReadOnly } from "@/lib/chat/agent";

describe("csv", () => {
  it("parses quoted commas, doubled quotes and newlines", () => {
    const rows = parseCsv('a,b\n"x, y","say ""hi"""\n"multi\nline",z\n');
    expect(rows).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["multi\nline", "z"]]);
  });
  it("round-trips and defuses spreadsheet formulas", () => {
    const out = toCsv(["v"], [["=SUM(A1)"], ["a,b"]]);
    expect(out).toContain("'=SUM(A1)");
    expect(parseCsv(out)[2]).toEqual(["a,b"]);
  });
  it("maps common header names to contact fields", () => {
    expect(mapHeaders(["E-mail", "First Name", "Company Website", "Job Title", "Whatever"])).toEqual(["email", "firstName", "domain", "title", null]);
  });
});

describe("article linter", () => {
  const long = "Answer first. " + "Plain words here. ".repeat(120);
  it("blocks unverified claims, an H1 and an over-long meta description", () => {
    const f = lintArticle({ title: "T", metaDescription: "x".repeat(170), bodyMarkdown: `# Title\n\n${long} [VERIFY: price]` });
    expect(f.filter((x) => x.severity === "blocking").map((x) => x.code).sort()).toEqual(["h1_in_body", "meta_too_long", "unverified_claims"]);
    expect(needsReview(f)).toBe(true);
  });
  it("only advises on style", () => {
    const f = lintArticle({ title: "T", metaDescription: "A fine description of the page that is long enough.", bodyMarkdown: `${long}\n\n## Section\n\nWe leverage a seamless, robust flow. [link](https://a.example)` });
    expect(needsReview(f)).toBe(false);
    expect(f.find((x) => x.code === "ai_vocabulary")?.message).toContain("leverage");
  });
  it("adds FAQPage only when there are question headings", () => {
    const body = "Intro.\n\n## How much does it cost?\n\nTwelve dollars.\n\n## Can I pay by ACH?\n\nYes.\n";
    const ld = articleJsonLd({ title: "T", description: "D", url: "https://x.example/t", date: "2026-11-26" }, { name: "X", domain: "x.example" }, body);
    const types = (ld[0]["@graph"] as { "@type": string }[]).map((n) => n["@type"]);
    expect(types).toEqual(["Organization", "WebSite", "Article", "FAQPage"]);
  });
});

describe("notification timing", () => {
  const rule = { batchingEnabled: false, batchWindowMinutes: 60, quietHoursStart: "22:00", quietHoursEnd: "07:00", quietHoursTimezone: "UTC" };
  it("holds messages until quiet hours end, across midnight", () => {
    const at = deliveryTime(new Date("2026-11-26T23:30:00Z"), rule, "insight");
    expect(at.toISOString()).toBe("2026-11-27T07:00:00.000Z");
  });
  it("sends outside quiet hours right away, and batches when asked", () => {
    expect(deliveryTime(new Date("2026-11-26T12:00:00Z"), rule, "insight").toISOString()).toBe("2026-11-26T12:00:00.000Z");
    expect(deliveryTime(new Date("2026-11-26T12:00:00Z"), { ...rule, batchingEnabled: true }, "insight").toISOString()).toBe("2026-11-26T13:00:00.000Z");
  });
  it("never batches errors", () => {
    expect(deliveryTime(new Date("2026-11-26T12:00:00Z"), { ...rule, batchingEnabled: true }, "error").toISOString()).toBe("2026-11-26T12:00:00.000Z");
  });
});

describe("sending windows and warm-up", () => {
  it("ramps a new inbox up day by day, capped", () => {
    const start = new Date("2026-11-01T00:00:00Z");
    expect(dailyCapacity({ provider: "gmail", dailyCap: 500, warmupStartedAt: start }, new Date("2026-11-01T10:00:00Z"))).toBe(15);
    expect(dailyCapacity({ provider: "gmail", dailyCap: 500, warmupStartedAt: start }, new Date("2026-11-05T10:00:00Z"))).toBe(35);
    expect(dailyCapacity({ provider: "workspace", dailyCap: 40, warmupStartedAt: start }, new Date("2026-12-01T10:00:00Z"))).toBe(40);
  });
  it("finds the next slot inside a timezone's working hours on a weekday", () => {
    // Saturday evening in Vancouver: the next slot is Monday 09:00 local
    const from = new Date("2026-11-28T03:00:00Z");
    const at = nextInWindow(from, (d) => inWindow(d, "America/Vancouver", "09:00", "17:00", [1, 2, 3, 4, 5]))!;
    expect(localParts(at, "America/Vancouver")).toEqual({ minutes: 9 * 60, weekday: 1 });
  });
});

describe("workflow schedules", () => {
  it("computes the next weekly run in the workflow's timezone", () => {
    const at = nextRunAt({ kind: "weekly", weekday: 1, time: "08:00" }, "America/Vancouver", new Date("2026-11-26T12:00:00Z"))!;
    expect(localParts(at, "America/Vancouver")).toEqual({ minutes: 8 * 60, weekday: 1 });
    expect(at > new Date("2026-11-26T12:00:00Z")).toBe(true);
  });
  it("has no next run for manual workflows", () => {
    expect(nextRunAt({ kind: "manual" }, "UTC")).toBeNull();
  });
});

describe("routing and small rules", () => {
  it("prefers literal API paths over parameters", () => {
    expect(matchOp("GET", "/prompts/cap")?.op.name).toBe("get_prompt_cap");
    expect(matchOp("DELETE", "/prompts/suggestions")?.op.name).toBe("cancel_prompt_suggestion");
    expect(matchOp("DELETE", "/prompts/prm_1")?.op.name).toBe("remove_prompt");
  });
  it("scores prompt similarity for de-duplication", () => {
    expect(similarity("best invoicing software for freelancers", "best invoicing app for freelancers")).toBeGreaterThan(0.5);
    expect(similarity("best invoicing software for freelancers", "how to file quarterly taxes")).toBeLessThan(0.2);
  });
  it("routes read-only questions to the fast path and requests to the agent", () => {
    expect(looksReadOnly("Why does Fernbill win agency questions?")).toBe(true);
    expect(looksReadOnly("Draft a page about agency billing")).toBe(false);
    expect(looksReadOnly("What should we do first? Make a chart")).toBe(false);
  });
  it("derives opportunity state from claims and drafts", () => {
    const base = { status: "suggested", claimKind: null, claimExpiresAt: null, creationFailure: null } as never;
    expect(opportunityState(base, undefined)).toBe("planned");
    expect(opportunityState({ ...(base as object), claimKind: "agent", claimExpiresAt: new Date(Date.now() + 60_000) } as never, undefined)).toBe("claimed");
    expect(opportunityState({ ...(base as object), claimKind: "agent", claimExpiresAt: new Date(Date.now() - 60_000) } as never, undefined)).toBe("planned");
    expect(opportunityState(base, { state: "draft" } as never)).toBe("open");
  });
  it("verifies Slack signatures and rejects stale ones", () => {
    process.env.SLACK_SIGNING_SECRET = "s3cret";
    const body = '{"type":"event_callback"}';
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = "v0=" + crypto.createHmac("sha256", "s3cret").update(`v0:${ts}:${body}`).digest("hex");
    expect(verifySlack(body, ts, sig)).toBe(true);
    expect(verifySlack(body, String(Number(ts) - 600), sig)).toBe(false);
    expect(verifySlack(body + " ", ts, sig)).toBe(false);
  });
});
