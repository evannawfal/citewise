import { and, desc, eq, exists, gte, inArray, ne, sql, type SQL } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { PlatformId } from "@/db/schema";

export type AnswerFilters = {
  range?: number;
  platform?: string;
  prompt?: string;
  topic?: string;
  company?: string; // "brand" or competitor id: answers that name it
  stance?: string;
  cited?: string; // "owned" | domain
  status?: string; // "failed" | "ok"
  run?: string;
  q?: string;
  page?: number;
};

export const PAGE_SIZE = 50;

export async function listAnswers(projectId: string, f: AnswerFilters) {
  const db = await getDb();
  const conds: SQL[] = [eq(s.answers.projectId, projectId)];
  if (f.range) conds.push(gte(s.answers.observedAt, new Date(Date.now() - f.range * 86_400_000)));
  if (f.platform) conds.push(eq(s.answers.platform, f.platform as PlatformId));
  if (f.prompt) conds.push(eq(s.answers.promptId, f.prompt));
  if (f.run) conds.push(eq(s.answers.runId, f.run));
  if (f.topic) conds.push(eq(s.prompts.topic, f.topic));
  if (f.status === "failed") conds.push(eq(s.answers.status, "failed"));
  else if (f.status !== "all") conds.push(inArray(s.answers.status, ["succeeded", "succeeded_no_citations", "failed"]));
  if (f.q) conds.push(sql`(${s.answers.text} ilike ${"%" + f.q + "%"} or ${s.promptVersions.text} ilike ${"%" + f.q + "%"})`);
  // A drill-down from a metric lists exactly the answers it counted, and
  // metrics leave out archived prompts
  if (f.company || f.cited) conds.push(ne(s.prompts.status, "archived"));
  if (f.company) {
    const mc = [eq(s.mentions.answerId, s.answers.id), eq(s.mentions.companyKey, f.company), sql`coalesce(${s.mentions.reviewerStance}, '') <> 'not_a_mention'`];
    if (f.stance) mc.push(sql`coalesce(${s.mentions.reviewerStance}, ${s.mentions.stance}) = ${f.stance}`);
    conds.push(exists(db.select({ x: sql`1` }).from(s.mentions).where(and(...mc))));
    conds.push(eq(s.prompts.scored, true));
  }
  if (f.cited) {
    const cc = [eq(s.citations.answerId, s.answers.id), f.cited === "owned" ? eq(s.citations.sourceType, "owned") : eq(s.citations.domain, f.cited)];
    conds.push(exists(db.select({ x: sql`1` }).from(s.citations).where(and(...cc))));
    if (f.cited === "owned") conds.push(eq(s.prompts.scored, true));
  }
  const where = and(...conds);
  const page = Math.max(1, f.page ?? 1);
  const [rows, [{ n }]] = await Promise.all([
    db
      .select({
        id: s.answers.id,
        platform: s.answers.platform,
        status: s.answers.status,
        observedAt: s.answers.observedAt,
        error: s.answers.error,
        model: s.answers.model,
        prompt: s.promptVersions.text,
        promptId: s.answers.promptId,
        topic: s.prompts.topic,
        scored: s.prompts.scored,
        runId: s.answers.runId,
      })
      .from(s.answers)
      .innerJoin(s.prompts, eq(s.prompts.id, s.answers.promptId))
      .innerJoin(s.promptVersions, eq(s.promptVersions.id, s.answers.promptVersionId))
      .where(where)
      .orderBy(desc(s.answers.observedAt), s.answers.id)
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.answers)
      .innerJoin(s.prompts, eq(s.prompts.id, s.answers.promptId))
      .innerJoin(s.promptVersions, eq(s.promptVersions.id, s.answers.promptVersionId))
      .where(where),
  ]);
  const ids = rows.map((r) => r.id);
  const [mentions, citations] = ids.length
    ? await Promise.all([db.select().from(s.mentions).where(inArray(s.mentions.answerId, ids)), db.select().from(s.citations).where(inArray(s.citations.answerId, ids))])
    : [[], []];
  return {
    total: Number(n),
    page,
    rows: rows.map((r) => {
      const ms = mentions.filter((m) => m.answerId === r.id && m.reviewerStance !== "not_a_mention");
      const brand = ms.find((m) => m.isBrand);
      const cs = citations.filter((c) => c.answerId === r.id);
      return {
        ...r,
        brand: brand ? { stance: brand.reviewerStance ?? brand.stance, listRank: brand.listRank } : null,
        competitors: ms.filter((m) => !m.isBrand).sort((a, b) => a.order - b.order).map((m) => m.companyName),
        citations: cs.length,
        ownCited: cs.some((c) => c.sourceType === "owned"),
      };
    }),
  };
}
