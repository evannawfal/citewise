import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { id, randomHex } from "@/lib/ids";
import { llmJson } from "@/lib/llm";
import * as credits from "@/lib/credits";
import { CREDIT_COSTS } from "@/lib/plans";
import { overview } from "@/lib/metrics";
import { platformInfo } from "@/lib/platforms";
import { rerank } from "@/lib/research";

const AskOut = z.object({
  answer: z.string().describe("Markdown. Refer to evidence as [A1], [A2] matching the answer labels given."),
  usedAnswers: z.array(z.string()),
  suggestedAction: z
    .object({ kind: z.enum(["new_page", "page_edit", "technical", "outreach", "community"]), title: z.string(), why: z.string() })
    .nullable(),
});

const words = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);

// Ask questions about the stored answers ("why does Fernbill win agency
// questions?"). The reply only uses evidence it is given and links to it.
export async function ask(projectId: string, userId: string, question: string) {
  const db = await getDb();
  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, projectId));
  const cost = CREDIT_COSTS.ask_message + CREDIT_COSTS.ask_tool;
  await credits.ensure(project.workspaceId, cost);
  await db.insert(s.askMessages).values({ id: id("ask"), projectId, userId, role: "user", content: question });

  const ov = await overview(projectId, { rangeDays: 30 });
  const since = new Date(Date.now() - 30 * 86_400_000);
  const rows = await db
    .select({ id: s.answers.id, platform: s.answers.platform, text: s.answers.text, prompt: s.promptVersions.text, observedAt: s.answers.observedAt })
    .from(s.answers)
    .innerJoin(s.promptVersions, eq(s.promptVersions.id, s.answers.promptVersionId))
    .where(and(eq(s.answers.projectId, projectId), gte(s.answers.observedAt, since), inArray(s.answers.status, ["succeeded", "succeeded_no_citations"])))
    .orderBy(desc(s.answers.observedAt))
    .limit(600);
  const q = words(question);
  const scored = rows
    .map((r) => {
      const w = words(`${r.prompt} ${r.text ?? ""}`);
      let hit = 0;
      for (const x of q) if (w.has(x)) hit++;
      return { r, hit };
    })
    .sort((a, b) => b.hit - a.hit)
    .slice(0, 14);
  const cites = scored.length ? await db.select().from(s.citations).where(inArray(s.citations.answerId, scored.map((x) => x.r.id))) : [];
  const labelled = scored.map((x, i) => ({ label: `A${i + 1}`, ...x.r, urls: cites.filter((c) => c.answerId === x.r.id).map((c) => c.url).slice(0, 6) }));

  const summary = [
    `Window: last 30 days, ${ov.window.inScope} in-scope answers.`,
    `Leaderboard (visibility): ${ov.leaderboard.map((l) => `${l.name} ${l.visibility.pct?.toFixed(0) ?? "n/a"}% (${l.visibility.num}/${l.visibility.den})`).join("; ")}`,
    `Topics: ${ov.topicRankings.map((t) => `${t.topic}: leader ${t.ranked[0]?.name} ${t.ranked[0]?.visibility.pct?.toFixed(0)}%, ${ov.brandName} rank ${t.brandRank}`).join("; ")}`,
    `Platforms: ${ov.providerBreakdown.map((p) => `${platformInfo(p.platform).label} ${p.visibility.pct?.toFixed(0) ?? "n/a"}%`).join("; ")}`,
  ].join("\n");

  const out = await llmJson({
    name: "ask_reply",
    system:
      `You answer questions about how AI assistants describe ${ov.brandName}, using only the metrics and stored answers provided. ` +
      "Quote or paraphrase specific answers and cite them as [A1] etc. If the evidence does not answer the question, say so plainly. " +
      "When a concrete piece of work would help, suggest one action; otherwise return null.",
    user: `Question: ${question}\n\nMetrics:\n${summary}\n\nStored answers:\n${labelled
      .map((a) => `[${a.label}] ${platformInfo(a.platform).label}, ${a.observedAt?.toISOString().slice(0, 10)}, prompt "${a.prompt}"\n${(a.text ?? "").slice(0, 1400)}\nCited: ${a.urls.join(", ") || "none"}`)
      .join("\n\n")}`,
    schema: AskOut,
    effort: "low",
    projectId,
  });
  const sources = labelled.filter((a) => out.usedAnswers.includes(a.label) || out.answer.includes(`[${a.label}]`)).map((a) => ({ answerId: a.id, label: a.label }));
  const mid = id("ask");
  await db.insert(s.askMessages).values({ id: mid, projectId, role: "assistant", content: out.answer, sources, suggestedAction: out.suggestedAction });
  await credits.charge(project.workspaceId, cost, "Ask", mid);
  return mid;
}

export async function addAskSuggestionToPlan(projectId: string, messageId: string) {
  const db = await getDb();
  const [m] = await db.select().from(s.askMessages).where(and(eq(s.askMessages.id, messageId), eq(s.askMessages.projectId, projectId)));
  if (!m?.suggestedAction) return null;
  const sa = m.suggestedAction;
  const aid = id("act");
  await db
    .insert(s.actions)
    .values({
      id: aid,
      projectId,
      fingerprint: `ask:${messageId}`,
      kind: sa.kind,
      problem: "other",
      title: sa.title,
      why: sa.why,
      details: [],
      impact: "medium",
      effort: "medium",
      score: 30,
      rank: 0,
      status: "suggested",
      evidence: { answerIds: m.sources.map((x) => x.answerId!).filter(Boolean), citationIds: [], urls: [] },
      completionToken: randomHex(16),
    })
    .onConflictDoNothing();
  await db.insert(s.actionEvents).values({ id: id("aev"), actionId: aid, kind: "proposed", actor: "ask", note: "Added from Ask" });
  await rerank(projectId);
  return aid;
}
