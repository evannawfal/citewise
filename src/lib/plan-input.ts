import type { Cadence } from "@/db/schema";

// The values the plan forms offer. Anything else in a submitted form is a
// tampered or stale request and is refused instead of clamped.
export const CREDIT_CHOICES = [1000, 2000, 5000, 10000] as const;
export const CADENCE_CHOICES = ["weekly", "every_other_day", "daily"] as const satisfies readonly Cadence[];
export const PROMPT_CAP_MIN = 50;
export const PROMPT_CAP_MAX = 1000;
export const PROMPT_CAP_STEP = 50;

export type PlanInput = { promptCap: number; cadence: (typeof CADENCE_CHOICES)[number]; monthlyCredits: number; claudeAddon: boolean };

export function parsePlanInput(raw: { promptCap: string; cadence: string; credits: string; claude: boolean }): { ok: true; value: PlanInput } | { ok: false; error: string } {
  const promptCap = Number(raw.promptCap);
  if (!Number.isInteger(promptCap) || promptCap < PROMPT_CAP_MIN || promptCap > PROMPT_CAP_MAX || promptCap % PROMPT_CAP_STEP !== 0) {
    return { ok: false, error: `Tracked prompts must be a multiple of ${PROMPT_CAP_STEP} from ${PROMPT_CAP_MIN} to ${PROMPT_CAP_MAX.toLocaleString("en-US")}.` };
  }
  const cadence = CADENCE_CHOICES.find((c) => c === raw.cadence);
  if (!cadence) return { ok: false, error: "Choose weekly, every other day or daily scans." };
  const monthlyCredits = CREDIT_CHOICES.find((n) => String(n) === raw.credits);
  if (!monthlyCredits) return { ok: false, error: `Monthly credits must be one of ${CREDIT_CHOICES.map((n) => n.toLocaleString("en-US")).join(", ")}.` };
  return { ok: true, value: { promptCap, cadence, monthlyCredits, claudeAddon: raw.claude } };
}
