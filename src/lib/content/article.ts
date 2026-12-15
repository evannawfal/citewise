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

// The review checks facts and coverage only. Style (hedging, filler, hype,
// AI vocabulary) is the linter's job, which runs on every revision for free.
const Critique = z.object({
  sections: z
    .array(
      z.object({
        heading: z.string().describe('The section\'s H2 heading exactly as written, or "intro" for the text before the first H2'),
        problems: z.array(z.string()).describe("Each problem and its fix: an unsupported claim about the company, or a buyer question this section should answer and does not"),
      }),
    )
    .describe("Only sections with a problem that would mislead the buyer or leave their question unanswered. Empty when the page is fine."),
  missing: z.array(z.string()).describe("Buyer questions no section answers; each becomes a new section"),
});

// Split a page into its intro and H2 sections, so a review can send back
// only the parts that need work.
function sections(md: string) {
  const parts: { heading: string; text: string }[] = [];
  for (const chunk of md.split(/\n(?=## )/)) {
    const m = /^## +(.+)/.exec(chunk);
    parts.push({ heading: m ? m[1].trim() : "intro", text: chunk });
  }
  return parts;
}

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

async function buyerQuestions(action: typeof s.actions.$inferSelect | undefined) {
  if (!action?.promptIds.length) return [];
  const db = await getDb();
  return db.select({ text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(inArray(s.prompts.id, action.promptIds));
}

function brandBlockFor(ctx: Awaited<ReturnType<typeof loadProjectContext>>) {
  return [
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
}

// Fact-check a draft, then rewrite only the sections the check flagged and
// add sections for buyer questions it left unanswered. Shared by fresh
// drafts and edit requests so both get the same review.
// keep: section texts that must come through unchanged, and no new sections
// are added, when the page is someone's working draft rather than a fresh one.
async function reviewBody(o: { body: string; brandBlock: string; questions: string[]; projectId: string; keep?: Set<string> }) {
  const { body, brandBlock, projectId } = o;
  const crit = await llmJson({
    name: "article_critique",
    tier: "fast",
    system:
      "You fact-check a draft page against the company facts and the buyer questions. Flag two things only: claims about the company the facts do not support, and buyer questions the page leaves unanswered. " +
      "Ignore style, tone and wording; another check handles those. The fix for an unsupported company claim is an inline [VERIFY: ...] marker or removing it, never a disclaimer to the reader. Be specific.",
    user: `${brandBlock}\n\nBuyer questions:\n${o.questions.join("\n")}\n\nDraft:\n${body}`,
    schema: Critique,
    effort: "low",
    projectId,
  });
  // Only the sections the review flagged are rewritten, in parallel,
  // instead of the whole page on the larger model
  const parts = sections(body);
  const flagged = new Map(crit.sections.filter((x) => x.problems.length).map((x) => [x.heading.replace(/^#+\s*/, "").trim().toLowerCase(), x.problems]));
  const fixed = await Promise.all(
    parts.map(async (p) => {
      const problems = flagged.get(p.heading.toLowerCase());
      if (!problems || o.keep?.has(p.text.trim())) return p.text;
      const out = await llmText({
        tier: "fast",
        system: `Revise one section of a Markdown page to fix the listed problems and nothing else. Keep its heading line exactly. An unsupported claim about the company gets an inline [VERIFY: ...] marker or is removed, never a disclaimer to the reader. ${WRITING_RULES} Return only the revised section.`,
        user: `${brandBlock}\n\nProblems:\n${problems.map((x) => `- ${x}`).join("\n")}\n\nSection:\n${p.text}`,
        maxOutputTokens: 4000,
        effort: "low",
        purpose: "article_revision",
        projectId,
      });
      return out.trim() || p.text;
    }),
  );
  let added: string[] = [];
  if (crit.missing.length && !o.keep) {
    const more = await llmText({
      tier: "fast",
      system: `Write the missing H2 sections of a Markdown page, one per buyer question listed, each answering it directly. ${WRITING_RULES} Return only the new sections.`,
      user: `${brandBlock}\n\nUnanswered buyer questions:\n${crit.missing.map((x) => `- ${x}`).join("\n")}\n\nThe page so far, for context:\n${fixed.join("\n").slice(0, 12000)}`,
      maxOutputTokens: 4000,
      effort: "low",
      purpose: "article_revision",
      projectId,
    });
    added = more.trim() ? [more.trim()] : [];
  }
  return [...fixed, ...added].join("\n");
}

// An edit request changes the page as it stands, hand edits included, and
// touches only what the instruction asks for. Priced as a quick draft.
async function reviseArticle(c: typeof s.content.$inferSelect, instruction: string) {
  const db = await getDb();
  const [rev] = await db.select().from(s.contentRevisions).where(eq(s.contentRevisions.id, c.currentRevisionId!));
  if (!rev) return false;
  const ctx = await loadProjectContext(c.projectId);
  const cost = CREDIT_COSTS.article_quick;
  try {
    await credits.ensure(ctx.project.workspaceId, cost);
    const [action] = c.actionId ? await db.select().from(s.actions).where(eq(s.actions.id, c.actionId)) : [];
    const questions = (await buyerQuestions(action)).map((p) => p.text);
    const brandBlock = brandBlockFor(ctx);
    const revised = await llmText({
      system: `Revise a Markdown page according to the editor's instruction. Change only what the instruction asks for; keep every other heading, sentence, list, link and [VERIFY: ...] marker exactly as written, including wording that looks hand-edited. ${WRITING_RULES} Return the whole revised page and nothing else.`,
      user: `${brandBlock}\n\nEditor's instruction: ${instruction}\n\nCurrent page:\n${rev.bodyMarkdown}`,
      maxOutputTokens: 12000,
      effort: "low",
      purpose: "article_revision",
      projectId: c.projectId,
    });
    if (!revised.trim()) throw new Error("The edit came back empty. The page was left as it was.");
    // Sections the edit left alone are the person's own text and stay as written
    const keep = new Set(sections(rev.bodyMarkdown).map((p) => p.text.trim()));
    const body = (await reviewBody({ body: revised.trim(), brandBlock, questions, projectId: c.projectId, keep })).trim().replace(/^#\s+[^\n]*\n+/, "");
    const { storeRevision } = await import("./opportunities");
    const kw = rev.frontmatter.keywords;
    await storeRevision(
      c.id,
      { title: rev.frontmatter.title ?? c.title, metaDescription: rev.frontmatter.description ?? null, slug: rev.frontmatter.slug ?? c.slug, keywords: kw ? kw.split(",").map((k) => k.trim()).filter(Boolean) : [], bodyMarkdown: body },
      "vayl",
      { instruction, basisRevisionId: rev.id, plan: rev.plan, sources: rev.sources },
    );
    await credits.charge(ctx.project.workspaceId, cost, "Article, edit requested", c.id);
    await notify({ workspaceId: ctx.project.workspaceId, projectId: ctx.project.id, category: "action_required", eventType: "geo.content.drafted", title: "Your edit is ready", message: c.title, href: `/p/${ctx.project.id}/content/${c.id}` });
  } catch (e) {
    await db.update(s.content).set({ state: "draft", error: (e as Error).message.slice(0, 500), updatedAt: new Date() }).where(eq(s.content.id, c.id));
    throw e;
  }
  return true;
}

// Researched articles: outline from the evidence, draft, critique, revise.
// One-shot drafts skip the critique pass and cost less. With an instruction
// and an existing revision the page is revised in place instead.
export async function writeArticle(contentId: string, opts: { mode: "agent" | "one_shot"; instruction?: string }) {
  const db = await getDb();
  const [c] = await db.select().from(s.content).where(eq(s.content.id, contentId));
  if (!c) return;
  if (opts.instruction && c.currentRevisionId && (await reviseArticle(c, opts.instruction))) return;
  const ctx = await loadProjectContext(c.projectId);
  const [action] = c.actionId ? await db.select().from(s.actions).where(eq(s.actions.id, c.actionId)) : [];
  const cost = opts.mode === "agent" ? CREDIT_COSTS.article_agent : CREDIT_COSTS.article_quick;
  try {
    await credits.ensure(ctx.project.workspaceId, cost);
    const prompts = await buyerQuestions(action);
    const evidenceAnswers = action?.evidence.answerIds.length ? await db.select().from(s.answers).where(inArray(s.answers.id, action.evidence.answerIds.slice(0, 6))) : [];
    const evMentions = evidenceAnswers.length ? await db.select().from(s.mentions).where(inArray(s.mentions.answerId, evidenceAnswers.map((a) => a.id))) : [];
    const excerpts = evidenceAnswers
      .flatMap((a) => evMentions.filter((m) => m.answerId === a.id).slice(0, 3).map((m) => `${a.platform}: "${sentenceAround(a.text ?? "", m.charStart, m.charEnd).text.slice(0, 240)}"`))
      .slice(0, 12);
    const brandBlock = brandBlockFor(ctx);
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
    if (opts.mode === "agent") body = await reviewBody({ body, brandBlock, questions: prompts.map((p) => p.text), projectId: c.projectId });
    // The title lives in front matter; drop a leading H1 if the model added one
    body = body.trim().replace(/^#\s+[^\n]*\n+/, "");
    const articlePlan: ArticlePlan = { title: plan.title, angle: plan.angle, audience: plan.audience, outline: plan.outline, sources: plan.sources, claimsToCheck: plan.claimsToCheck };
    const { storeRevision } = await import("./opportunities");
    await storeRevision(
      c.id,
      { title: plan.title, metaDescription: plan.description.slice(0, 160), slug: slugify(plan.title), keywords: [], bodyMarkdown: body.trim() },
      "vayl",
      { instruction: opts.instruction ?? null, plan: articlePlan, sources: (action?.evidence.urls ?? []).slice(0, 12).map((url) => ({ url })) },
    );
    if (action) await db.update(s.actions).set({ claimKind: null, claimedBy: null, claimExpiresAt: null }).where(eq(s.actions.id, action.id));
    await credits.charge(ctx.project.workspaceId, cost, opts.mode === "agent" ? "Article, researched and written" : "Article, quick draft", c.id);
    if (action) await db.insert(s.actionEvents).values({ id: id("aev"), actionId: action.id, kind: "drafted", actor: "vayl", note: `Draft "${plan.title}" ready for review` });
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
