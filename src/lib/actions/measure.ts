import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { normalizeUrl } from "@/lib/analyzer/urls";

export type Measure = { before: { n: number; named: number }; after: { n: number; named: number }; doneUrlCites: number };

type Measurable = { id: string; promptIds: string[]; doneAt: Date | null; doneUrl: string | null };

const WINDOW = 30 * 86_400_000;

// Answers to an action's own prompts in the 30 days before it was done versus
// everything after. One batch of queries serves any number of actions.
export async function measureActions(projectId: string, actions: Measurable[]): Promise<Map<string, Measure>> {
  const out = new Map<string, Measure>();
  const todo = actions.filter((a) => a.doneAt && a.promptIds.length);
  if (!todo.length) return out;
  const db = await getDb();
  const promptIds = [...new Set(todo.flatMap((a) => a.promptIds))];
  const from = new Date(Math.min(...todo.map((a) => a.doneAt!.getTime())) - WINDOW);
  const to = new Date(Math.max(...todo.map((a) => a.doneAt!.getTime())) + WINDOW * 3);
  const rows = await db
    .select({ id: s.answers.id, promptId: s.answers.promptId, observedAt: s.answers.observedAt })
    .from(s.answers)
    .innerJoin(s.prompts, eq(s.prompts.id, s.answers.promptId))
    .where(and(eq(s.prompts.projectId, projectId), inArray(s.answers.promptId, promptIds), inArray(s.answers.status, ["succeeded", "succeeded_no_citations"]), gte(s.answers.observedAt, from), lt(s.answers.observedAt, to)));
  const ms = rows.length ? await db.select({ answerId: s.mentions.answerId }).from(s.mentions).where(and(inArray(s.mentions.answerId, rows.map((r) => r.id)), eq(s.mentions.isBrand, true))) : [];
  const named = new Set(ms.map((m) => m.answerId));

  const afterByAction = new Map<string, { id: string }[]>();
  for (const a of todo) {
    const mine = rows.filter((r) => a.promptIds.includes(r.promptId) && r.observedAt && r.observedAt.getTime() >= a.doneAt!.getTime() - WINDOW && r.observedAt.getTime() < a.doneAt!.getTime() + WINDOW * 3);
    const before = mine.filter((r) => r.observedAt! < a.doneAt!);
    const after = mine.filter((r) => r.observedAt! >= a.doneAt!);
    afterByAction.set(a.id, after);
    out.set(a.id, { before: { n: before.length, named: before.filter((r) => named.has(r.id)).length }, after: { n: after.length, named: after.filter((r) => named.has(r.id)).length }, doneUrlCites: 0 });
  }

  const withUrl = todo.filter((a) => a.doneUrl && afterByAction.get(a.id)!.length);
  if (withUrl.length) {
    const cs = await db.select({ answerId: s.citations.answerId, u: s.citations.normalizedUrl }).from(s.citations).where(inArray(s.citations.answerId, [...new Set(withUrl.flatMap((a) => afterByAction.get(a.id)!.map((r) => r.id)))]));
    for (const a of withUrl) {
      const ids = new Set(afterByAction.get(a.id)!.map((r) => r.id));
      const target = normalizeUrl(a.doneUrl!);
      out.get(a.id)!.doneUrlCites = cs.filter((c) => ids.has(c.answerId) && c.u === target).length;
    }
  }
  return out;
}

export function nextScan(p: { cadence: string; nextScanAt: Date | null }): "manual" | "due" | Date {
  if (p.cadence === "manual" || !p.nextScanAt) return "manual";
  return p.nextScanAt.getTime() <= Date.now() ? "due" : p.nextScanAt;
}
