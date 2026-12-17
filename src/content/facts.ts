import type { Cadence, PlatformId } from "@/db/schema";
import { OPS } from "@/lib/api/ops";
import { PROMPT_CAP_MIN } from "@/lib/plan-input";
import { cad, DEFAULT_PLAN, answersPerMonth, SERVICE_PLANS, TRIAL_DAYS } from "@/lib/plans";
import { platformInfo } from "@/lib/platforms";

// What articles may say about Vayl. Everything here is read from the code that
// charges for it or runs it, so a change there reaches every page.

export const num = (n: number) => n.toLocaleString("en-US");

export const ENGINES = DEFAULT_PLAN.platforms;
export const engineName = (id: PlatformId) => platformInfo(id).label;

// Answers a month for the questions a workspace starts with. The question
// count is a total for the workspace, shared by every project in it.
const answers = (cadence: Cadence) => answersPerMonth({ promptCap: PROMPT_CAP_MIN, cadence, platformCount: ENGINES.length });

export const VAYL = {
  questions: PROMPT_CAP_MIN,
  credits: DEFAULT_PLAN.monthlyCredits,
  engines: ENGINES.length,
  trialDays: TRIAL_DAYS,
  operations: OPS.length,
  price: cad(SERVICE_PLANS[0].monthly),
  managedPrice: cad(SERVICE_PLANS[1].monthly),
  weeklyAnswers: answers("weekly"),
  dailyAnswers: answers("daily"),
};
