import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findMatches, rankCompanies } from "@/lib/analyzer/match";
import { demandWeight, placesFor } from "@/lib/metrics";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "citewise-mkt-"));
process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const mention = (key: string, listRank: number | null, at: number) =>
  ({ companyKey: key, listRank, charStart: at, reviewerStance: null }) as never;
const other = (key: string, listRank: number | null, at: number | null) => ({ competitorId: key, listRank, charStart: at }) as never;

describe("places count every company named", () => {
  it("puts the brand second behind an untracked company that leads the list", () => {
    const text = "1. **Brightledger**: books\n2. **Ledgerline**: invoices\n3. **Fernbill**: templates";
    const tracked = findMatches(text, [
      { key: "brand", name: "Ledgerline", isBrand: true, terms: ["Ledgerline"], exclusions: [] },
      { key: "fern", name: "Fernbill", isBrand: false, terms: ["Fernbill"], exclusions: [] },
    ]);
    const others = findMatches(text, [{ key: "bright", name: "Brightledger", isBrand: false, terms: ["Brightledger"], exclusions: [] }]);
    // Ranked among tracked companies only, the brand looked first
    expect(rankCompanies(text, tracked).get("brand")).toBe(1);
    const ranks = rankCompanies(text, [...tracked, ...others]);
    expect(ranks.get("bright")).toBe(1);
    expect(ranks.get("brand")).toBe(2);
  });

  it("orders unlisted companies by first mention, after the listed ones", () => {
    const p = placesFor([mention("brand", null, 50), mention("fern", 1, 10)], [other("bright", null, 5)], () => true);
    expect(p.get("fern")).toBe(1);
    expect(p.get("bright")).toBe(2);
    expect(p.get("brand")).toBe(3);
    // Excluded companies take no place
    expect(placesFor([mention("brand", null, 50)], [other("bright", null, 5)], (k) => k !== "bright").get("brand")).toBe(1);
  });

  it("weights category questions by the log of monthly searches", () => {
    expect(demandWeight(null)).toBe(1);
    expect(demandWeight(0)).toBe(1);
    expect(demandWeight(990)).toBeCloseTo(3, 5);
    expect(demandWeight(99_990)).toBeCloseTo(5, 5);
  });
});

describe("sample project, niche and category", () => {
  it("ranks against untracked companies and reports the two question sets apart", { timeout: 120_000 }, async () => {
    const { getDb, schema: s } = await import("@/db");
    const { eq } = await import("drizzle-orm");
    const { findOrCreateUser, ensureWorkspace } = await import("@/lib/auth");
    const { createDemoProject } = await import("@/lib/services/projects");
    const { overview } = await import("@/lib/metrics");
    const db = await getDb();
    const u = await findOrCreateUser("mkt@example.com");
    const wid = await ensureWorkspace(u.id, "W");
    const pid = await createDemoProject(wid);

    const others = await db.select().from(s.otherMentions).where(eq(s.otherMentions.projectId, pid));
    expect(others.length).toBeGreaterThan(0);
    expect(others.some((o) => o.listRank === 1)).toBe(true);

    const ov = await overview(pid, { rangeDays: 90 });
    const untracked = ov.leaderboard.filter((l) => !l.tracked);
    expect(untracked.map((l) => l.name)).toContain("Brightledger");
    expect(untracked.every((l) => l.recommendation.den === 0)).toBe(true);
    expect(ov.brand.companiesNamed).toBeGreaterThanOrEqual(ov.leaderboard.length);

    expect(ov.scopes.category.prompts).toBe(5);
    expect(ov.scopes.niche.prompts).toBeGreaterThan(5);
    expect(ov.scopes.category.withDemand).toBe(5);
    expect(ov.scopes.category.weightedVisibility).not.toBeNull();
    // The sample brand is strong in its niche and weaker on the category at large
    expect(ov.scopes.niche.visibility.pct!).toBeGreaterThan(ov.scopes.category.visibility.pct!);

    const brand = ov.brand;
    expect(brand.prominence).toBeGreaterThan(0);
    expect(brand.prominence!).toBeLessThanOrEqual(brand.visibility.pct!);
    expect(brand.shareOfVoice.den).toBeGreaterThan(brand.visibility.num);

    const cat = await overview(pid, { rangeDays: 90, scope: "category" });
    expect(new Set(cat.topicRankings.map((t) => t.topic))).toEqual(new Set(["Freelance invoicing", "Invoicing software"]));
  });
});
