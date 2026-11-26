import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import type { ArticlePlan } from "@/db/schema";
import { id, slugify } from "@/lib/ids";
void id;
import { llmJson, llmText } from "@/lib/llm";
import { loadProjectContext } from "@/lib/data/context";
import * as credits from "@/lib/credits";
import { CREDIT_COSTS } from "@/lib/plans";
import { notify } from "@/lib/notify";
import { sentenceAround } from "@/lib/analyzer/match";

const Plan = z.object({
  title: z.string(),
  angle: z.string(),
  audience: z.string(),
  outline: z.array(z.object({ heading: z.string(), points: z.array(z.string()) })),
  sources: z.array(z.string()),
  claimsToCheck: z.array(z.string()),
  description: z.string(),
});

const Critique = z.object({
  problems: z.array(z.string()),
  unsupportedClaims: z.array(z.string()),
  needsRevision: z
    .boolean()
    .describe("True only if a problem would mislead the buyer or embarrass the company if published: an unsupported claim, a wrong or missing answer to the buyer's question, or text about the writing process. Style nits alone are false."),
});

// Rules every writing step follows, so the review pass cannot bring back
// hedging that the draft step avoided.
const WRITING_RULES = [
  "Write in the company's voice, to the buyer. The buyer's question is about their problem; answer it first, then show where the company fits.",
  "Teach with well-established general knowledge about the topic (how things work, the options, the trade-offs). Claims about the company itself use only the company facts.",
  "Never write about the writing process, the facts you were given, what this page can confirm, or whether something is verified or confirmed.",
  "If the company lacks something the buyer needs, say so once in one plain sentence and point to the kind of tool that covers it. Do not list missing features.",
  "Never claim a capability the company facts do not mention. A [VERIFY: what is needed] marker is only for a missing detail (a number, a limit, a name) about something the facts do mention.",
  "Never invent statistics, customers, quotes, awards or prices. Name competitors fairly. Short paragraphs; lists where they help scanning. No front matter, no H1.",
].join(" ");

// Researched articles: outline from the evidence, draft, critique, revise.
// One-shot drafts skip the critique pass and cost less.
export async function writeArticle(contentId: string, opts: { mode: "agent" | "one_shot"; instruction?: string }) {
  const db = await getDb();
  const [c] = await db.select().from(s.content).where(eq(s.content.id, contentId));
  if (!c) return;
  const ctx = await loadProjectContext(c.projectId);
  const [action] = c.actionId ? await db.select().from(s.actions).where(eq(s.actions.id, c.actionId)) : [];
  const cost = opts.mode === "agent" ? CREDIT_COSTS.article_agent : CREDIT_COSTS.article_quick;
  try {
    await credits.ensure(ctx.project.workspaceId, cost);
    const prompts = action?.promptIds.length
      ? await db.select({ text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(inArray(s.prompts.id, action.promptIds))
      : [];
    const evidenceAnswers = action?.evidence.answerIds.length ? await db.select().from(s.answers).where(inArray(s.answers.id, action.evidence.answerIds.slice(0, 6))) : [];
    const evMentions = evidenceAnswers.length ? await db.select().from(s.mentions).where(inArray(s.mentions.answerId, evidenceAnswers.map((a) => a.id))) : [];
    const excerpts = evidenceAnswers
      .flatMap((a) => evMentions.filter((m) => m.answerId === a.id).slice(0, 3).map((m) => `${a.platform}: "${sentenceAround(a.text ?? "", m.charStart, m.charEnd).text.slice(0, 240)}"`))
      .slice(0, 12);
    const brandBlock = [
      `Company: ${ctx.brand.name} (${ctx.ownedDomain})`,
      ctx.brand.positioning ? `Positioning: ${ctx.brand.positioning}` : "",
      ctx.brand.audience ? `Audience: ${ctx.brand.audience}` : "",
      ctx.brand.tone ? `Voice: ${ctx.brand.tone}` : "",
      ctx.brand.contentStyle ? `Content rules: ${ctx.brand.contentStyle}` : "",
      `Company facts:\n${ctx.brand.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "(none; state no specific prices or numbers about the company)"}`,
      `Competitors: ${ctx.tracked.map((t) => t.name).join(", ")}`,
    ]
      .filter(Boolean)
      .join("\n");
    const task = [
      `Work item: ${action?.title ?? c.title}`,
      action ? `Why: ${action.why}\n${action.details.map((d) => `- ${d}`).join("\n")}` : "",
      prompts.length ? `Buyer questions the page should answer:\n${prompts.map((p) => `- ${p.text}`).join("\n")}` : "",
      excerpts.length ? `What AI assistants currently say:\n${excerpts.join("\n")}` : "",
      action?.evidence.urls.length ? `Sources they cite:\n${action.evidence.urls.slice(0, 8).join("\n")}` : "",
      opts.instruction ? `Editor's instruction: ${opts.instruction}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const plan = await llmJson({
      name: "article_plan",
      system:
        "You plan pages, published on the company's own site, that answer a buyer's question so well that AI assistants cite them. " +
        "The buyer's question is about their problem, not about the company: the title and first paragraph answer that question directly (how to do it, what kinds of tools exist, what to look for). " +
        "Then the page gives practical, specific help, compares options fairly where that serves the reader, and positions the company honestly. " +
        "If the facts show the company does not cover part of the need, pick an angle that is still genuinely useful (a how-to or decision guide) and say plainly which part the company handles. " +
        "Well-established general knowledge about the topic (how a payment rail works, what a tax form is for, typical trade-offs) is welcome and expected. " +
        "Claims about the company itself must come from the company facts; any other claim about it goes in claimsToCheck. " +
        "Outline points are written for the reader; notes about what needs checking go only in claimsToCheck. Plan 700 to 1,200 words.",
      user: `${brandBlock}\n\n${task}`,
      schema: Plan,
      effort: "low",
      projectId: c.projectId,
    });
    let body = await llmText({
      system: `Write the page in Markdown from the plan. Start with a two or three sentence direct answer to the buyer's question. Use the plan's headings as H2s. ${WRITING_RULES}`,
      user: `${brandBlock}\n\nPlan:\n${JSON.stringify(plan, null, 2)}`,
      maxOutputTokens: 12000,
      effort: "low",
      purpose: "article_draft",
      projectId: c.projectId,
    });
    if (opts.mode === "agent") {
      const crit = await llmJson({
        name: "article_critique",
        tier: "fast",
        system:
          "You review a draft page for unsupported claims about the company, missing answers to the buyer questions, filler, hype, and text that hedges or talks about the writing process instead of helping the buyer. " +
          "The fix for an unsupported company claim is an inline [VERIFY: ...] marker, never a disclaimer to the reader. Flag pages that focus on the company more than on answering the buyer's question. Be specific.",
        user: `${brandBlock}\n\nBuyer questions:\n${prompts.map((p) => p.text).join("\n")}\n\nDraft:\n${body}`,
        schema: Critique,
        effort: "low",
        projectId: c.projectId,
      });
      // A full rewrite costs as much as the draft, so revise only when the
      // review found something that matters.
      if (crit.needsRevision) {
        body = await llmText({
          system: `Revise the Markdown page to fix every listed problem. An unsupported claim about the company gets an inline [VERIFY: ...] marker or is removed, never a disclaimer to the reader. ${WRITING_RULES} Return only the revised Markdown.`,
          user: `${brandBlock}\n\nProblems:\n${crit.problems.map((p) => `- ${p}`).join("\n")}\nUnsupported claims:\n${crit.unsupportedClaims.map((p) => `- ${p}`).join("\n")}\n\nDraft:\n${body}`,
          maxOutputTokens: 12000,
          effort: "low",
          purpose: "article_revision",
          projectId: c.projectId,
        });
      }
    }
    // The title lives in front matter; drop a leading H1 if the model added one
    body = body.trim().replace(/^#\s+[^\n]*\n+/, "");
    const articlePlan: ArticlePlan = { title: plan.title, angle: plan.angle, audience: plan.audience, outline: plan.outline, sources: plan.sources, claimsToCheck: plan.claimsToCheck };
    const { storeRevision } = await import("./opportunities");
    await storeRevision(
      c.id,
      { title: plan.title, metaDescription: plan.description.slice(0, 160), slug: slugify(plan.title), keywords: [], bodyMarkdown: body.trim() },
      "jam",
      { instruction: opts.instruction ?? null, plan: articlePlan, sources: (action?.evidence.urls ?? []).slice(0, 12).map((url) => ({ url })) },
    );
    if (action) await db.update(s.actions).set({ claimKind: null, claimedBy: null, claimExpiresAt: null }).where(eq(s.actions.id, action.id));
    await credits.charge(ctx.project.workspaceId, cost, opts.mode === "agent" ? "Article, researched and written" : "Article, quick draft", c.id);
    if (action) await db.insert(s.actionEvents).values({ id: id("aev"), actionId: action.id, kind: "drafted", actor: "jam", note: `Draft "${plan.title}" ready for review` });
    await notify({ workspaceId: ctx.project.workspaceId, projectId: ctx.project.id, category: "action_required", eventType: "geo.content.drafted", title: "A draft is ready", message: plan.title, href: `/p/${ctx.project.id}/content/${c.id}` });
  } catch (e) {
    if (action) await db.update(s.actions).set({ claimKind: null, claimedBy: null, claimExpiresAt: null, creationFailure: { code: (e as Error).name === "InsufficientCreditsError" ? "insufficient_credits" : "failed", message: (e as Error).message.slice(0, 300), at: new Date().toISOString() } }).where(eq(s.actions.id, action.id));
    await db.update(s.content).set({ state: c.currentRevisionId ? "draft" : "failed", error: (e as Error).message.slice(0, 500), updatedAt: new Date() }).where(eq(s.content.id, c.id));
    throw e;
  }
}

export function renderMarkdownFile(rev: { frontmatter: Record<string, string>; bodyMarkdown: string }, title: string) {
  const fm = { title, ...rev.frontmatter };
  const yaml = Object.entries(fm)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join("\n");
  return `---\n${yaml}\n---\n\n${rev.bodyMarkdown}\n`;
}
