// Pure rules shared by the Answers, Answer and Prompts pages. They live apart
// from the queries so the same wording of "not named" and "not winning" can be
// tested without a database.

export type NamedCompany = { key: string; name: string; isBrand: boolean; tracked: boolean; listRank: number | null; charStart: number | null };

// Order of appearance in one answer: companies on a ranked list come first by
// list place, then the rest by where they first appear in the text. A company
// seen twice keeps its earliest place. This matches how metrics assign places.
export function orderNamed(items: NamedCompany[]): NamedCompany[] {
  const best = new Map<string, NamedCompany>();
  const at = (c: NamedCompany) => c.charStart ?? Number.MAX_SAFE_INTEGER;
  for (const c of items) {
    const seen = best.get(c.key);
    if (!seen || (c.listRank != null && (seen.listRank == null || c.listRank < seen.listRank)) || (c.listRank == seen.listRank && at(c) < at(seen))) best.set(c.key, c);
  }
  const all = [...best.values()];
  const listed = all.filter((c) => c.listRank != null).sort((a, b) => a.listRank! - b.listRank! || at(a) - at(b));
  const rest = all.filter((c) => c.listRank == null).sort((a, b) => at(a) - at(b));
  return [...listed, ...rest];
}

// What the Answers table shows next to the brand's own verdict.
export function rivalsOf(items: NamedCompany[]) {
  const ordered = orderNamed(items);
  const rivals = ordered.filter((c) => !c.isBrand).map((c) => ({ name: c.name, tracked: c.tracked }));
  const first = ordered[0];
  return { rivals, firstRival: first && !first.isBrand ? first.name : null };
}

// The answers a "You are not named" filter must list: the same scope the
// metrics use, so an empty or failed call is never read as an absence.
export function isNotNamed(a: { status: string; scored: boolean; archived: boolean; brandNamed: boolean }) {
  return (a.status === "succeeded" || a.status === "succeeded_no_citations") && a.scored && !a.archived && !a.brandNamed;
}

export type PromptRow = { scored: boolean; executions: number; topic: string; text: string | null; visibility: { pct: number | null }; visibilityRank: number | null };

const hasData = (p: PromptRow) => p.scored && p.executions > 0 && p.visibility.pct != null;

// Not winning: named in under half of the answers, or a rival is named more often.
export function isNotWinning(p: PromptRow) {
  return hasData(p) && (p.visibility.pct! < 50 || (p.visibilityRank ?? 1) > 1);
}

export function byTopic(a: PromptRow, b: PromptRow) {
  return a.topic.localeCompare(b.topic) || (a.text ?? "").localeCompare(b.text ?? "");
}

// Weakest first. Prompts with no data to judge sit at the end, not the top.
export function byWeakest(a: PromptRow, b: PromptRow) {
  const A = hasData(a);
  const B = hasData(b);
  if (A !== B) return A ? -1 : 1;
  if (!A) return byTopic(a, b);
  return a.visibility.pct! - b.visibility.pct! || b.executions - a.executions || byTopic(a, b);
}

export type Verdict = { named: boolean; label: string };

// One engine's verdict on one scan, from its answers' brand labels. Several
// repetitions read as "Named in 2 of 3".
export function verdictOf(answers: { stance: string | null; listRank: number | null }[]): Verdict {
  const named = answers.filter((a) => a.stance != null);
  if (answers.length === 1) {
    const a = answers[0];
    if (a.stance == null) return { named: false, label: "Not named" };
    const word = a.stance === "recommended" ? "Recommended" : a.stance === "negative" ? "Negative" : "Named";
    return { named: true, label: a.listRank ? `${word}, #${a.listRank}` : word };
  }
  if (!named.length) return { named: false, label: "Not named" };
  return { named: true, label: named.length === answers.length ? "Named in all" : `Named in ${named.length} of ${answers.length}` };
}
