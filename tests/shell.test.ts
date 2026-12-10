import { describe, expect, it } from "vitest";
import { parsePlanInput } from "@/lib/plan-input";

const ok = { promptCap: "100", cadence: "daily", credits: "5000", claude: true };

describe("parsePlanInput", () => {
  it("accepts the values the form offers", () => {
    expect(parsePlanInput(ok)).toEqual({ ok: true, value: { promptCap: 100, cadence: "daily", monthlyCredits: 5000, claudeAddon: true } });
  });

  it("accepts the range edges", () => {
    expect(parsePlanInput({ ...ok, promptCap: "50" }).ok).toBe(true);
    expect(parsePlanInput({ ...ok, promptCap: "1000" }).ok).toBe(true);
  });

  it.each(["", "abc", "49", "75", "1050", "-50", "NaN", "Infinity", "100.5"])("refuses prompt capacity %j", (promptCap) => {
    expect(parsePlanInput({ ...ok, promptCap }).ok).toBe(false);
  });

  it.each(["", "manual", "hourly", "Daily"])("refuses cadence %j", (cadence) => {
    expect(parsePlanInput({ ...ok, cadence }).ok).toBe(false);
  });

  it.each(["", "0", "999999", "1500", "abc"])("refuses credits %j", (credits) => {
    expect(parsePlanInput({ ...ok, credits }).ok).toBe(false);
  });
});
