import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import type { ActionKind } from "@/db/schema";
import { id, randomHex } from "@/lib/ids";
import { llmJson } from "@/lib/llm";
import { cachedOverview } from "@/lib/metrics";
import { platformInfo } from "@/lib/platforms";
import { rerank } from "@/lib/research";

const AskOut = z.object({
  needsTools: z
    .boolean()
    .describe("True when the question asks to do something, needs data not given here (contacts, campaigns, social posts, content drafts, settings), or needs the web. Then leave answer empty."),
  toolGroups: z
    .array(z.enum(["setup", "plan", "content", "outreach", "social", "workflows"]))
    .describe("When needsTools is true: which kinds of tools the agent will need (setup: brand, competitors, prompts; plan: actions, research; content: drafts, publishing; outreach: contacts, email; social: posts, creators; workflows). Otherwise empty."),
  answer: z.string().describe("Markdown. Refer to evidence as [A1], [A2] matching the answer labels given."),
  usedAnswers: z.array(z.string()),
  suggestedAction: z
    .object({ kind: z.enum(["new_page", "page_edit", "technical", "outreach", "community"]), title: z.string(), why: z.string() })
    .nullable(),
});

const words = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);

// The fast path for read-only questions about visibility ("why does Fernbill
// win agency questions?"): one model call over the metrics and the stored
// answers most related to the question, no tool loop. The model also says
// when the question needs tools, and the agent takes over.
export async function answerFromEvidence(projectId: string, question: string) {
  const db = await getDb();
  const ov = await cachedOverview(projectId, 30);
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
    `Leaderboard (visibility, every company named): ${ov.leaderboard.map((l) => `${l.name}${l.tracked ? "" : " [not tracked]"} ${l.visibility.pct?.toFixed(0) ?? "n/a"}% (${l.visibility.num}/${l.visibility.den})`).join("; ")}`,
    `Niche questions (from the company's own site): ${ov.scopes.niche.prompts} questions, ${ov.brandName} ${ov.scopes.niche.visibility.pct?.toFixed(0) ?? "n/a"}%, rank ${ov.scopes.niche.rank ?? "n/a"}. Category questions (from the category alone): ${ov.scopes.category.prompts} questions, ${ov.brandName} ${(ov.scopes.category.weightedVisibility ?? ov.scopes.category.visibility.pct)?.toFixed(0) ?? "n/a"}% demand-weighted, rank ${ov.scopes.category.rank ?? "n/a"}, named most: ${ov.scopes.category.leader?.name ?? "n/a"}.`,
    `Topics: ${ov.topicRankings.map((t) => `${t.topic}: leader ${t.ranked[0]?.name} ${t.ranked[0]?.visibility.pct?.toFixed(0)}%, ${ov.brandName} rank ${t.brandRank}`).join("; ")}`,
    `Platforms: ${ov.providerBreakdown.map((p) => `${platformInfo(p.platform).label} ${p.visibility.pct?.toFixed(0) ?? "n/a"}%`).join("; ")}`,
  ].join("\n");

  const out = await llmJson({
    name: "ask_reply",
    tier: "fast",
    system:
      `You answer questions about how AI assistants describe ${ov.brandName}, using only the metrics and stored answers provided. ` +
      "Quote or paraphrase specific answers and cite them as [A1] etc. Give numbers with their counts (12 of 40). If the evidence does not answer the question, say so plainly. " +
      "When a concrete piece of work would help, suggest one action; otherwise return null.",
    user: `Question: ${question}\n\nMetrics:\n${summary}\n\nStored answers:\n${labelled
      .map((a) => `[${a.label}] ${platformInfo(a.platform).label}, ${a.observedAt?.toISOString().slice(0, 10)}, prompt "${a.prompt}"\n${(a.text ?? "").slice(0, 1400)}\nCited: ${a.urls.join(", ") || "none"}`)
      .join("\n\n")}`,
    schema: AskOut,
    effort: "low",
    projectId,
    // Hand-overs are logged apart, so the usage page shows how often this
    // call is spent and then the agent runs anyway
    purposeOf: (o) => (o.needsTools ? "ask_reply_handoff" : "ask_reply"),
  });
  const sources = labelled.filter((a) => out.usedAnswers.includes(a.label) || out.answer.includes(`[${a.label}]`)).map((a) => ({ answerId: a.id, label: a.label }));
  return { needsTools: out.needsTools, toolGroups: out.toolGroups ?? [], answer: out.answer, sources, suggestedAction: out.suggestedAction };
}

// "Ask, then act": a suggestion from a chat answer becomes a plan item.
export async function addSuggestionToPlan(projectId: string, sourceId: string, sa: { kind: ActionKind; title: string; why: string }, answerIds: string[] = []) {
  const db = await getDb();
  const aid = id("act");
  await db
    .insert(s.actions)
    .values({
      id: aid,
      projectId,
      fingerprint: `ask:${sourceId}`,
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
      evidence: { answerIds, citationIds: [], urls: [] },
      completionToken: randomHex(16),
    })
    .onConflictDoNothing();
  const [a] = await db.select({ id: s.actions.id }).from(s.actions).where(and(eq(s.actions.projectId, projectId), eq(s.actions.fingerprint, `ask:${sourceId}`)));
  await db.insert(s.actionEvents).values({ id: id("aev"), actionId: a.id, kind: "proposed", actor: "chat", note: "Added from chat" });
  await rerank(projectId);
  return a.id;
}
