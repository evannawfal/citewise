// The one-line summary a measuring step leaves for the digest. Every number
// keeps its sample size, and a window with no answers says so instead of
// showing zeros.

export type MeasureFacts = {
  rangeDays: number;
  inScope: number;
  hasPrior: boolean;
  visibility: { num: number; den: number; pct: number | null };
  visibilityDelta: number | null;
  deltaVsBaseline: number | null;
  rank: number | null;
  companiesNamed: number;
  leader: { name: string; pct: number | null; isBrand: boolean } | null;
};

const signed = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return r === 0 ? "no change" : `${r > 0 ? "+" : ""}${r} pts`;
};

export function measureSummary(f: MeasureFacts): string {
  if (!f.inScope || f.visibility.pct == null) return `No answers were collected in the last ${f.rangeDays} days, so there is no visibility figure to report. Run a scan to get one.`;
  const parts = [`Visibility ${f.visibility.pct.toFixed(1)}% (${f.visibility.num} of ${f.inScope} answers)`];
  if (f.visibilityDelta != null) parts.push(f.visibilityDelta === 0 ? `no change vs the previous ${f.rangeDays} days` : `${signed(f.visibilityDelta)} vs the previous ${f.rangeDays} days`);
  else if (!f.hasPrior) parts.push("no earlier period to compare with");
  if (f.deltaVsBaseline != null) parts.push(f.deltaVsBaseline === 0 ? "no change since baseline" : `${signed(f.deltaVsBaseline)} since baseline`);
  else parts.push("baseline set");
  const sentences = [`${parts.join(", ")}.`];
  if (f.rank != null && f.companiesNamed > 0) sentences.push(`Ranked ${f.rank} of ${f.companiesNamed} companies named.`);
  if (f.leader) sentences.push(f.leader.isBrand ? "You lead." : `Leader: ${f.leader.name}${f.leader.pct != null ? ` (${f.leader.pct.toFixed(1)}%)` : ""}.`);
  return sentences.join(" ");
}
