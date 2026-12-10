import { describe, expect, it } from "vitest";
import { byTopic, byWeakest, isNotNamed, isNotWinning, orderNamed, rivalsOf, verdictOf, type NamedCompany, type PromptRow } from "@/lib/data/explore";

const co = (key: string, o: Partial<NamedCompany> = {}): NamedCompany => ({ key, name: key.toUpperCase(), isBrand: key === "brand", tracked: true, listRank: null, charStart: null, ...o });

describe("who is named first", () => {
  it("puts listed companies first by list place, then the rest by position in the text", () => {
    const out = orderNamed([co("a", { charStart: 5 }), co("b", { listRank: 2, charStart: 90 }), co("c", { listRank: 1, charStart: 120 })]);
    expect(out.map((c) => c.key)).toEqual(["c", "b", "a"]);
  });

  it("keeps one entry per company, at its earliest place", () => {
    const out = orderNamed([co("a", { charStart: 80 }), co("a", { charStart: 10 }), co("b", { charStart: 40 })]);
    expect(out.map((c) => [c.key, c.charStart])).toEqual([["a", 10], ["b", 40]]);
  });

  it("includes untracked rivals and names the first one when the brand is behind", () => {
    const r = rivalsOf([co("brand", { listRank: 3 }), co("x", { listRank: 1, tracked: false }), co("y", { listRank: 2 })]);
    expect(r.rivals).toEqual([{ name: "X", tracked: false }, { name: "Y", tracked: true }]);
    expect(r.firstRival).toBe("X");
  });

  it("names no first rival when the brand leads or nobody is named", () => {
    expect(rivalsOf([co("brand", { listRank: 1 }), co("x", { listRank: 2 })]).firstRival).toBeNull();
    expect(rivalsOf([])).toEqual({ rivals: [], firstRival: null });
  });
});

describe("You are not named", () => {
  const base = { status: "succeeded", scored: true, archived: false, brandNamed: false };
  it("lists a successful scored answer without the brand", () => expect(isNotNamed(base)).toBe(true));
  it("does not list answers that name the brand", () => expect(isNotNamed({ ...base, brandNamed: true })).toBe(false));
  it("never counts failed or unfinished calls as an absence", () => {
    for (const status of ["failed", "queued", "running"]) expect(isNotNamed({ ...base, status })).toBe(false);
  });
  it("counts answers without citation data", () => expect(isNotNamed({ ...base, status: "succeeded_no_citations" })).toBe(true));
  it("leaves out unscored and archived prompts", () => {
    expect(isNotNamed({ ...base, scored: false })).toBe(false);
    expect(isNotNamed({ ...base, archived: true })).toBe(false);
  });
});

const p = (topic: string, pct: number | null, executions = 4, o: Partial<PromptRow> = {}): PromptRow => ({ scored: true, executions, topic, text: topic, visibility: { pct }, visibilityRank: 1, ...o });

describe("prompt order and the Not winning filter", () => {
  it("sorts weakest first and puts prompts with no data last", () => {
    const rows = [p("none", null, 0), p("strong", 90), p("weak", 10), p("unscored", 0, 4, { scored: false }), p("mid", 40)];
    expect(rows.sort(byWeakest).map((r) => r.topic)).toEqual(["weak", "mid", "strong", "none", "unscored"]);
  });

  it("breaks ties with the prompt that has more answers", () => {
    const rows = [p("few", 20, 2), p("many", 20, 9)];
    expect(rows.sort(byWeakest).map((r) => r.topic)).toEqual(["many", "few"]);
  });

  it("sorts by topic on request", () => {
    expect([p("b", 10), p("a", 90)].sort(byTopic).map((r) => r.topic)).toEqual(["a", "b"]);
  });

  it("flags low visibility, or a rival ahead, but not missing data", () => {
    expect(isNotWinning(p("low", 30))).toBe(true);
    expect(isNotWinning(p("behind", 80, 4, { visibilityRank: 2 }))).toBe(true);
    expect(isNotWinning(p("leading", 80))).toBe(false);
    expect(isNotWinning(p("empty", null, 0))).toBe(false);
    expect(isNotWinning(p("unscored", 10, 4, { scored: false }))).toBe(false);
  });
});

describe("engine verdicts", () => {
  it("reads one answer as recommended, named or not named", () => {
    expect(verdictOf([{ stance: "recommended", listRank: 2 }])).toEqual({ named: true, label: "Recommended, #2" });
    expect(verdictOf([{ stance: "neutral", listRank: null }])).toEqual({ named: true, label: "Named" });
    expect(verdictOf([{ stance: null, listRank: null }])).toEqual({ named: false, label: "Not named" });
  });

  it("summarises repeated answers", () => {
    const a = { stance: "neutral", listRank: null };
    const n = { stance: null, listRank: null };
    expect(verdictOf([a, n, a]).label).toBe("Named in 2 of 3");
    expect(verdictOf([n, n]).named).toBe(false);
    expect(verdictOf([a, a]).label).toBe("Named in all");
  });
});
