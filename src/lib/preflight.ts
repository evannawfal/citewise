import type { PlatformId } from "@/db/schema";
import { engineModel, type Credential } from "@/lib/engine-models";
import { platformInfo } from "@/lib/platforms";
import { brightDataProblem } from "@/lib/providers/brightdata";
import { dataForSeoProblem } from "@/lib/providers/dataforseo";

// Checks made before a scan is queued, so one that cannot be paid for is
// refused with a reason instead of failing on every question. Only Bright
// Data and DataForSEO can be checked without paying for a call.

const VENDOR: Partial<Record<Credential, "brightdata" | "dataforseo">> = { brightdata: "brightdata", brightdata_serp: "brightdata", dataforseo: "dataforseo" };

// `answers` is how many each engine will be asked for; `models` the route each uses
export async function scanProblems(answers: Partial<Record<PlatformId, number>>, models: Partial<Record<PlatformId, string>>, urgent: boolean): Promise<string[]> {
  const need = { brightdata: { answers: 0, usd: 0, engines: [] as string[] }, dataforseo: { answers: 0, usd: 0, engines: [] as string[] } };
  for (const [platform, n] of Object.entries(answers) as [PlatformId, number][]) {
    const m = engineModel(platform, models[platform] ?? "");
    const vendor = m && VENDOR[m.needs];
    if (!vendor) continue;
    need[vendor].answers += n;
    need[vendor].usd += n * (m.usd?.[urgent ? "manual" : "scheduled"] ?? 0);
    need[vendor].engines.push(platformInfo(platform).label);
  }
  const { brightdata: b, dataforseo: d } = need;
  const [bright, dfs] = await Promise.all([b.answers ? brightDataProblem(b.answers) : null, d.answers ? dataForSeoProblem(d.usd) : null]);
  const line = (engines: string[], problem: string | null) => (problem ? [`${engines.join(", ")}: ${problem.replace(/\.$/, "")}.`] : []);
  return [...line(b.engines, bright), ...line(d.engines, dfs)];
}
