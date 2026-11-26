import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id, slugify } from "@/lib/ids";
import { loadProjectContext } from "@/lib/data/context";
import * as credits from "@/lib/credits";
import { CREDIT_COSTS } from "@/lib/plans";
import { lintArticle, needsReview, articleJsonLd, type ArticleFields } from "./lint";

// Opportunities are the new_page actions seen from the writing side. Either
// the Citewise pipeline or an outside agent can write one, never both: a
// claim is a lease with an expiry, taken with a conditional update so two
// writers racing for the same page cannot both win.

export class OpportunityError extends Error {
  constructor(message: string, public code: "not_found" | "conflict" | "invalid" = "conflict") {
    super(message);
  }
}

type Action = typeof s.actions.$inferSelect;
type Content = typeof s.content.$inferSelect;

export function opportunityState(a: Action, c: Content | undefined) {
  const claimed = a.claimKind && a.claimExpiresAt && a.claimExpiresAt > new Date();
  if (a.status === "dismissed") return "dismissed";
  if (c?.state === "writing") return "writing";
  if (claimed) return a.claimKind === "agent" ? "claimed" : "writing";
  if (c && (c.state === "draft" || c.state === "published")) return "open";
  if (a.creationFailure) return "creation_failed";
  return "planned";
}

export async function listOpportunities(projectId: string) {
  const db = await getDb();
  const acts = await db.select().from(s.actions).where(and(eq(s.actions.projectId, projectId), eq(s.actions.kind, "new_page"), sql`${s.actions.status} <> 'superseded'`)).orderBy(s.actions.rank);
  const cs = acts.length ? await db.select().from(s.content).where(and(inArray(s.content.actionId, acts.map((a) => a.id)), isNull(s.content.discardedAt))) : [];
  return acts.map((a) => {
    const c = cs.filter((x) => x.actionId === a.id).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0];
    return {
      id: a.id,
      projectId,
      kind: "create_page" as const,
      title: a.title,
      rationale: a.why,
      topic: a.topic,
      score: a.score,
      rank: a.rank,
      state: opportunityState(a, c),
      dismissedAt: a.status === "dismissed" ? a.updatedAt : null,
      creationFailure: a.creationFailure,
      contentId: c?.id ?? null,
      claim: a.claimKind && a.claimExpiresAt && a.claimExpiresAt > new Date() ? { kind: a.claimKind, claimedBy: a.claimedBy, expiresAt: a.claimExpiresAt } : null,
    };
  });
}

async function getNewPage(projectId: string, actionId: string) {
  const db = await getDb();
  const [a] = await db.select().from(s.actions).where(and(eq(s.actions.id, actionId), eq(s.actions.projectId, projectId), eq(s.actions.kind, "new_page")));
  if (!a) throw new OpportunityError("No such opportunity", "not_found");
  return a;
}

export async function claim(projectId: string, actionId: string, kind: "agent" | "pipeline", by: string, minutes = 60) {
  const db = await getDb();
  await getNewPage(projectId, actionId);
  const live = await db.select({ id: s.content.id }).from(s.content).where(and(eq(s.content.actionId, actionId), inArray(s.content.state, ["writing", "draft"]), isNull(s.content.discardedAt)));
  if (live.length) throw new OpportunityError("A draft already exists for this page.");
  const until = new Date(Date.now() + minutes * 60_000);
  const won = await db
    .update(s.actions)
    .set({ claimKind: kind, claimedBy: by, claimExpiresAt: until, creationFailure: null, status: "in_progress", updatedAt: new Date() })
    .where(and(eq(s.actions.id, actionId), or(isNull(s.actions.claimExpiresAt), lt(s.actions.claimExpiresAt, new Date()), eq(s.actions.claimedBy, by))))
    .returning({ id: s.actions.id });
  if (!won.length) throw new OpportunityError("Someone else is writing this page right now.");
  return { kind, claimedAt: new Date(), expiresAt: until };
}

export async function release(projectId: string, actionId: string, by?: string) {
  const db = await getDb();
  await db
    .update(s.actions)
    .set({ claimKind: null, claimedBy: null, claimExpiresAt: null })
    .where(and(eq(s.actions.id, actionId), eq(s.actions.projectId, projectId), by ? eq(s.actions.claimedBy, by) : sql`true`));
}

export async function reportFailure(projectId: string, actionId: string, code: string, message: string) {
  const db = await getDb();
  await db.update(s.actions).set({ creationFailure: { code, message: message.slice(0, 500), at: new Date().toISOString() }, claimKind: null, claimedBy: null, claimExpiresAt: null, status: "suggested" }).where(and(eq(s.actions.id, actionId), eq(s.actions.projectId, projectId)));
}

// Everything an outside agent needs to write the page as Citewise would:
// the buyer questions, the voice, the sources AI cites, where the file goes
// and how to hand it back.
export async function brief(projectId: string, actionId: string) {
  const db = await getDb();
  const a = await getNewPage(projectId, actionId);
  const ctx = await loadProjectContext(projectId);
  const prompts = a.promptIds.length ? await db.select({ text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(inArray(s.prompts.id, a.promptIds)) : [];
  const cites = a.evidence.answerIds.length ? await db.select({ url: s.citations.url, title: s.citations.title, domain: s.citations.domain }).from(s.citations).where(inArray(s.citations.answerId, a.evidence.answerIds)) : [];
  const sources = [...new Map(cites.map((c) => [c.url, c])).values()].slice(0, 15);
  const [gh] = await db.select().from(s.destinations).where(and(eq(s.destinations.projectId, projectId), eq(s.destinations.platform, "github")));
  const priorTitles = await db.select({ title: s.content.title, url: s.content.publishedUrl }).from(s.content).where(and(eq(s.content.projectId, projectId), inArray(s.content.state, ["draft", "published"]))).orderBy(desc(s.content.updatedAt)).limit(20);
  return {
    opportunityId: a.id,
    title: a.title,
    why: a.why,
    details: a.details,
    targetPrompts: prompts.map((p) => p.text),
    voice: { brand: ctx.brand.name, domain: ctx.ownedDomain, positioning: ctx.brand.positioning, audience: ctx.brand.audience, tone: ctx.brand.tone, contentStyle: ctx.brand.contentStyle, facts: ctx.brand.facts, competitors: ctx.tracked.map((c) => c.name) },
    research: { sources: sources.map((c) => ({ url: c.url, title: c.title, domain: c.domain })) },
    // Earlier pages, so the new one links to them instead of repeating them
    relatedContent: priorTitles,
    rules: [
      "Answer the buyer's question in the first two or three sentences.",
      "Claims about the company use only the facts above; mark anything else [VERIFY: what is needed].",
      "Body is Markdown with H2 sections, no H1 and no front matter.",
      "metaDescription is at most 160 characters.",
    ],
    delivery: gh ? { repository: `${gh.owner}/${gh.repo}`, baseBranch: gh.baseBranch, contentRoot: gh.contentRoot, fileExtension: gh.format ?? "md", requiredFrontmatter: ["title", "description", "slug", "date"], publicRoutePattern: gh.publicRoutePattern } : null,
    submit: { method: "POST", path: "/v1/content", body: { opportunityId: a.id, article: { title: "string", metaDescription: "string, 160 max", slug: "string", keywords: ["string"], bodyMarkdown: "string" } } },
    creditsCharged: 0,
  };
}

// Store a revision with its lint findings and structured data.
export async function storeRevision(contentId: string, article: ArticleFields, source: "jam" | "agent" | "user", extra: { instruction?: string | null; basisRevisionId?: string | null; plan?: (typeof s.contentRevisions.$inferInsert)["plan"]; sources?: { url: string; title?: string }[] } = {}) {
  const db = await getDb();
  const [c] = await db.select().from(s.content).where(eq(s.content.id, contentId));
  const ctx = await loadProjectContext(c.projectId);
  const [gh] = await db.select().from(s.destinations).where(and(eq(s.destinations.projectId, c.projectId), eq(s.destinations.platform, "github")));
  const slug = slugify(article.slug || article.title);
  const date = new Date().toISOString().slice(0, 10);
  const description = article.metaDescription ?? "";
  const url = gh?.publicRoutePattern ? gh.publicRoutePattern.replace("{slug}", slug) : null;
  const findings = lintArticle(article);
  const rid = id("rev");
  await db.insert(s.contentRevisions).values({
    id: rid,
    contentId,
    source,
    instruction: extra.instruction ?? null,
    plan: extra.plan ?? null,
    basisRevisionId: extra.basisRevisionId ?? c.currentRevisionId,
    frontmatter: { title: article.title, description, slug, date, ...(article.keywords?.length ? { keywords: article.keywords.join(", ") } : {}) },
    bodyMarkdown: article.bodyMarkdown.trim(),
    findings,
    sources: extra.sources ?? [],
    jsonLd: articleJsonLd({ title: article.title, description, url, date }, { name: ctx.brand.name, domain: ctx.ownedDomain }, article.bodyMarkdown),
  });
  await db.update(s.content).set({ title: article.title, slug, state: "draft", currentRevisionId: rid, error: null, updatedAt: new Date() }).where(eq(s.content.id, contentId));
  return { revisionId: rid, findings, needsReview: needsReview(findings) };
}

const FIVE = ["title", "metaDescription", "slug", "keywords", "bodyMarkdown"];

export function validateArticle(a: Record<string, unknown>): ArticleFields {
  const extra = Object.keys(a).filter((k) => !FIVE.includes(k));
  if (extra.length) throw new OpportunityError(`Unknown article fields: ${extra.join(", ")}. Send exactly title, metaDescription, slug, keywords, bodyMarkdown.`, "invalid");
  if (typeof a.title !== "string" || a.title.length < 5) throw new OpportunityError("title is required", "invalid");
  if (typeof a.bodyMarkdown !== "string" || a.bodyMarkdown.length < 200) throw new OpportunityError("bodyMarkdown must be at least 200 characters", "invalid");
  if (typeof a.metaDescription === "string" && a.metaDescription.length > 160) throw new OpportunityError("metaDescription is over 160 characters", "invalid");
  return { title: a.title, metaDescription: (a.metaDescription as string) ?? null, slug: (a.slug as string) ?? slugify(a.title), keywords: Array.isArray(a.keywords) ? (a.keywords as string[]) : [], bodyMarkdown: a.bodyMarkdown };
}

// An outside agent hands back a written page: stored as a draft for review,
// and its claim released.
export async function submitFromAgent(projectId: string, actionId: string, articleIn: Record<string, unknown>, by: string) {
  const db = await getDb();
  const a = await getNewPage(projectId, actionId);
  const article = validateArticle(articleIn);
  const cid = id("cnt");
  await db.insert(s.content).values({ id: cid, projectId, actionId: a.id, title: article.title, slug: slugify(article.slug ?? article.title), state: "writing" });
  const r = await storeRevision(cid, article, "agent");
  await release(projectId, actionId);
  await db.insert(s.actionEvents).values({ id: id("aev"), actionId: a.id, kind: "drafted", actor: by, note: "Draft stored by an agent" });
  return { contentId: cid, ...r };
}

// "Plan now": draft the top open pages, as many as asked and credits allow.
export async function planBatch(projectId: string, count = 3, actor = "user") {
  const db = await getDb();
  const ex = await import("@/lib/actions/execute");
  const [p] = await db.select().from(s.projects).where(eq(s.projects.id, projectId));
  const opps = (await listOpportunities(projectId)).filter((o) => o.state === "planned" || o.state === "creation_failed").slice(0, Math.min(20, count));
  const started: string[] = [];
  let reason: string | null = null;
  for (const o of opps) {
    const bal = await credits.balance(p.workspaceId);
    if (bal < CREDIT_COSTS.article_agent) {
      reason = `Credits ran out after ${started.length} draft${started.length === 1 ? "" : "s"}.`;
      break;
    }
    try {
      const r = await ex.executeAction(o.id, { mode: "agent", actor });
      if (r.kind === "content") started.push(r.contentId);
    } catch (e) {
      reason = (e as Error).message;
    }
  }
  if (!opps.length) reason = "No open pages on the plan.";
  return { requested: count, started, reason };
}

export async function discardContent(projectId: string, contentId: string) {
  const db = await getDb();
  await db.update(s.content).set({ discardedAt: new Date(), state: "discarded", updatedAt: new Date() }).where(and(eq(s.content.id, contentId), eq(s.content.projectId, projectId)));
}

export async function restoreContent(projectId: string, contentId: string) {
  const db = await getDb();
  await db.update(s.content).set({ discardedAt: null, state: "draft", updatedAt: new Date() }).where(and(eq(s.content.id, contentId), eq(s.content.projectId, projectId), eq(s.content.state, "discarded")));
}

export async function expireClaims() {
  const db = await getDb();
  await db.update(s.actions).set({ claimKind: null, claimedBy: null, claimExpiresAt: null }).where(and(lt(s.actions.claimExpiresAt, new Date()), gt(s.actions.claimExpiresAt, new Date(0))));
}
