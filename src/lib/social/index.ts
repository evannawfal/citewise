import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import type { SocialPlatform } from "@/db/schema";
import { id, randomHex } from "@/lib/ids";
import { loadProjectContext } from "@/lib/data/context";
import { findMatches } from "@/lib/analyzer/match";
import { normalizeUrl } from "@/lib/analyzer/urls";
import { llmAvailable, llmJson, llmText } from "@/lib/llm";
import { notify } from "@/lib/notify";
import * as credits from "@/lib/credits";
import { CREDIT_COSTS } from "@/lib/plans";
import { rerank } from "@/lib/research";
import { searchPlatform, socialConfigured } from "./sources";

// Social monitoring is ranked for AI visibility, not volume: a thread that
// assistants already cite, or someone asking for a recommendation in the
// category, is worth more than a popular post that names the brand.

export async function createMonitor(projectId: string, input: { name: string; terms: string[]; excludeTerms?: string[]; platforms: SocialPlatform[] }) {
  const db = await getDb();
  const mid = id("mon");
  await db.insert(s.socialMonitors).values({ id: mid, projectId, name: input.name, terms: input.terms.filter(Boolean).slice(0, 12), excludeTerms: input.excludeTerms ?? [], platforms: input.platforms });
  return mid;
}

// A first monitor from the brand: its name, its competitors and the
// category phrasing from the tracked prompts.
export async function defaultMonitorTerms(projectId: string) {
  const ctx = await loadProjectContext(projectId);
  return { brand: [ctx.brand.name, ...ctx.brand.aliases.slice(0, 2)], competitors: ctx.tracked.slice(0, 6).map((c) => c.name) };
}

export async function runMonitor(monitorId: string) {
  const db = await getDb();
  const [m] = await db.select().from(s.socialMonitors).where(eq(s.socialMonitors.id, monitorId));
  if (!m || m.status !== "active") return { added: 0 };
  const ctx = await loadProjectContext(m.projectId);
  const errors: string[] = [];
  let added = 0;
  const cited = new Map<string, number>();
  const cs = await db.select({ url: s.citations.normalizedUrl, n: sql<number>`count(*)::int` }).from(s.citations).where(and(eq(s.citations.projectId, m.projectId), inArray(s.citations.sourceType, ["community", "social"]))).groupBy(s.citations.normalizedUrl);
  for (const c of cs) cited.set(c.url, Number(c.n));
  const excl = m.excludeTerms.map((t) => t.toLowerCase());
  for (const platform of m.platforms) {
    if (!socialConfigured(platform)) continue;
    for (const term of m.terms) {
      let posts;
      try {
        posts = await searchPlatform(platform, term.includes(" ") ? `"${term}"` : term);
      } catch (e) {
        errors.push(`${platform}: ${(e as Error).message}`);
        break;
      }
      for (const p of posts) {
        const body = `${p.title ?? ""}\n${p.text ?? ""}`;
        if (excl.some((x) => body.toLowerCase().includes(x))) continue;
        const matches = findMatches(body, ctx.matchables, ctx.brand.notConfusedWith);
        const competitors = [...new Set(matches.filter((x) => x.key !== "brand").map((x) => ctx.nameOf(x.key)))];
        const res = await db
          .insert(s.socialPosts)
          .values({
            id: id("soc"),
            projectId: m.projectId,
            monitorId: m.id,
            platform,
            ...p,
            matchedTerms: [term],
            mentionsBrand: matches.some((x) => x.key === "brand"),
            mentionsCompetitors: competitors,
            citedByAi: cited.get(normalizeUrl(p.url)) ?? 0,
          })
          .onConflictDoNothing()
          .returning({ id: s.socialPosts.id });
        added += res.length;
      }
    }
  }
  await db.update(s.socialMonitors).set({ lastRunAt: new Date(), lastError: errors.join("; ").slice(0, 500) || null }).where(eq(s.socialMonitors.id, m.id));
  if (added) await classifyNew(m.projectId);
  return { added, errors };
}

const Classified = z.object({
  posts: z.array(
    z.object({
      id: z.string(),
      sentiment: z.enum(["positive", "neutral", "negative"]),
      intent: z.enum(["asking_for_recommendation", "complaint", "comparison", "discussion", "other"]),
      relevance: z.number().describe("0 to 1: how relevant to the company's buyers and category"),
    }),
  ),
});

const ASKING = /\b(recommend|suggestions?|alternatives? to|best .{0,30}(for|to)|looking for|which .{0,20}(should|do you)|vs\.?|versus|anyone use)\b/i;
const NEG = /\b(hate|terrible|awful|scam|broken|worst|cancel(l?ed)?|refund|disappointed)\b/i;
const POS = /\b(love|great|awesome|recommend|best|happy with|switched to)\b/i;

type Ctx = Awaited<ReturnType<typeof loadProjectContext>>;
type Post = typeof s.socialPosts.$inferSelect;

function labelRequest(ctx: Ctx, rows: Post[]) {
  return {
    name: "social_labels",
    effort: "low" as const,
    system: "Label social posts for a marketing team. Intent asking_for_recommendation means the author wants a product or tool suggestion. Relevance is about the company's category and buyers, not whether the company is named.",
    user: `Company: ${ctx.brand.name}, ${ctx.brand.positioning ?? ctx.project.description ?? ""}. Competitors: ${ctx.tracked.map((t) => t.name).join(", ")}\n\n${rows.map((r) => `[${r.id}] ${r.community ?? r.platform}: ${r.title ?? ""} ${(r.text ?? "").slice(0, 500)}`).join("\n\n")}`,
    schema: Classified,
  };
}

async function unlabelled(projectId: string, ids?: string[]) {
  const db = await getDb();
  const conds = [eq(s.socialPosts.projectId, projectId), isNull(s.socialPosts.intent)];
  if (ids) conds.push(inArray(s.socialPosts.id, ids.length ? ids : ["-"]));
  return db.select().from(s.socialPosts).where(and(...conds)).limit(60);
}

// New posts are labelled through the batch when it is on (they wait a few
// hours at half the price), otherwise straight away.
async function classifyNew(projectId: string) {
  const rows = await unlabelled(projectId);
  if (!rows.length) return;
  const ctx = await loadProjectContext(projectId);
  const batch = await import("@/lib/batch");
  if (llmAvailable() && !ctx.project.isDemo && batch.batchEnabled()) {
    if (await batch.hasOpenItems("social_labels", projectId)) return;
    await batch.queueBatchItem("social_labels", projectId, projectId, { postIds: rows.map((r) => r.id) });
    return;
  }
  await classifyRows(ctx, rows);
}

async function classifyRows(ctx: Ctx, rows: Post[]) {
  let labels: z.infer<typeof Classified>["posts"] = [];
  if (llmAvailable() && !ctx.project.isDemo) {
    try {
      labels = (await llmJson({ ...labelRequest(ctx, rows), tier: "label", projectId: ctx.project.id })).posts;
    } catch (e) {
      console.warn("[social] labels fell back to rules:", (e as Error).message);
    }
  }
  await applyLabels(ctx, rows, labels);
}

export const socialLabelBatch = {
  build: async (item: { projectId: string; payload: Record<string, unknown> }) => {
    const rows = await unlabelled(item.projectId, item.payload.postIds as string[]);
    if (!rows.length) return null;
    return { customId: item.projectId, ...labelRequest(await loadProjectContext(item.projectId), rows) };
  },
  apply: async (item: { projectId: string; payload: Record<string, unknown> }, out: unknown) => {
    const rows = await unlabelled(item.projectId, item.payload.postIds as string[]);
    await applyLabels(await loadProjectContext(item.projectId), rows, (out as z.infer<typeof Classified>).posts);
  },
  fallback: async (item: { projectId: string; payload: Record<string, unknown> }) => {
    const rows = await unlabelled(item.projectId, item.payload.postIds as string[]);
    if (rows.length) await classifyRows(await loadProjectContext(item.projectId), rows);
  },
};

async function applyLabels(ctx: Ctx, rows: Post[], labels: z.infer<typeof Classified>["posts"]) {
  const db = await getDb();
  const projectId = ctx.project.id;
  for (const r of rows) {
    const body = `${r.title ?? ""} ${r.text ?? ""}`;
    const l = labels.find((x) => x.id === r.id) ?? {
      sentiment: NEG.test(body) ? "negative" : POS.test(body) ? "positive" : "neutral",
      intent: ASKING.test(body) ? "asking_for_recommendation" : "discussion",
      relevance: r.mentionsBrand || r.mentionsCompetitors.length ? 0.8 : 0.4,
    };
    await db.update(s.socialPosts).set({ sentiment: l.sentiment as "neutral", intent: l.intent as "other", relevance: Math.max(0, Math.min(1, l.relevance)) }).where(eq(s.socialPosts.id, r.id));
    // Someone asking for a recommendation in a thread AI already cites is
    // the best reply opportunity there is
    if (l.intent === "asking_for_recommendation" && (r.citedByAi > 0 || l.relevance >= 0.8) && r.status === "new") {
      await notify({ workspaceId: ctx.project.workspaceId, projectId, category: "insight", eventType: "social.opportunity", title: "Someone is asking for a recommendation", message: `${r.community ?? r.platform}: ${(r.title ?? r.text ?? "").slice(0, 140)}`, href: `/p/${projectId}/social?post=${r.id}`, data: { postId: r.id } });
    }
  }
}

// Rank for the reply queue: cited by AI first, then buyer intent, relevance
// and recency.
export function priority(p: typeof s.socialPosts.$inferSelect) {
  const ageDays = p.publishedAt ? (Date.now() - p.publishedAt.getTime()) / 86_400_000 : 30;
  return p.citedByAi * 3 + (p.intent === "asking_for_recommendation" ? 2 : p.intent === "comparison" ? 1.5 : 0) + (p.relevance ?? 0.4) * 2 + (p.mentionsCompetitors.length && !p.mentionsBrand ? 1 : 0) - Math.min(2, ageDays / 15);
}

export async function listPosts(projectId: string, f: { platform?: string; status?: string; intent?: string; days?: number } = {}) {
  const db = await getDb();
  const conds = [eq(s.socialPosts.projectId, projectId), gte(s.socialPosts.createdAt, new Date(Date.now() - (f.days ?? 30) * 86_400_000))];
  if (f.platform) conds.push(eq(s.socialPosts.platform, f.platform as SocialPlatform));
  if (f.status) conds.push(eq(s.socialPosts.status, f.status as "new"));
  if (f.intent) conds.push(eq(s.socialPosts.intent, f.intent as "other"));
  const rows = await db.select().from(s.socialPosts).where(and(...conds)).orderBy(desc(s.socialPosts.publishedAt)).limit(400);
  return rows.sort((a, b) => priority(b) - priority(a));
}

const STOP = new Set("the a an and or for to of in on with is are was it this that i you we my your our be have has do does can how what which who best any just not but from at as so if about vs".split(" "));

// Phrases that keep coming up across recent posts.
export async function trending(projectId: string, days = 7) {
  const db = await getDb();
  const rows = await db.select({ title: s.socialPosts.title, text: s.socialPosts.text }).from(s.socialPosts).where(and(eq(s.socialPosts.projectId, projectId), gte(s.socialPosts.publishedAt, new Date(Date.now() - days * 86_400_000))));
  const counts = new Map<string, number>();
  for (const r of rows) {
    const words = `${r.title ?? ""} ${(r.text ?? "").slice(0, 600)}`.toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) ?? [];
    const seen = new Set<string>();
    for (let i = 0; i < words.length - 1; i++) {
      if (STOP.has(words[i]) || STOP.has(words[i + 1])) continue;
      const bg = `${words[i]} ${words[i + 1]}`;
      if (!seen.has(bg)) counts.set(bg, (counts.get(bg) ?? 0) + 1);
      seen.add(bg);
    }
  }
  return [...counts.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([phrase, posts]) => ({ phrase, posts }));
}

export async function draftReply(postId: string) {
  const db = await getDb();
  const [p] = await db.select().from(s.socialPosts).where(eq(s.socialPosts.id, postId));
  if (!p) throw new Error("No such post");
  const ctx = await loadProjectContext(p.projectId);
  await credits.ensure(ctx.project.workspaceId, CREDIT_COSTS.social_reply);
  const draft = await llmText({
    system: `Write a reply for ${p.community ?? p.platform} from someone who works at the company. Help first: answer what the person asked with specifics. Mention the product only if it fits the question, and disclose the affiliation in one plain sentence. Match the platform's norms and length (Reddit and Hacker News dislike marketing). No hashtags, no emoji, no links unless given.`,
    user: `Company: ${ctx.brand.name} (${ctx.ownedDomain}). ${ctx.brand.positioning ?? ""}\nFacts:\n${ctx.brand.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "(none)"}\n\nPost (${p.url}):\n${p.title ?? ""}\n${(p.text ?? "").slice(0, 3000)}`,
    tier: "smart",
    effort: "low",
    purpose: "social_reply",
    projectId: p.projectId,
  });
  await db.update(s.socialPosts).set({ replyDraft: draft.trim() }).where(eq(s.socialPosts.id, p.id));
  await credits.charge(ctx.project.workspaceId, CREDIT_COSTS.social_reply, "Social reply draft", p.id, "social_reply");
  return draft;
}

// Put a thread on the plan as community work, so it is tracked and measured
// like the rest.
export async function addPostToPlan(postId: string) {
  const db = await getDb();
  const [p] = await db.select().from(s.socialPosts).where(eq(s.socialPosts.id, postId));
  if (!p) throw new Error("No such post");
  const aid = id("act");
  await db
    .insert(s.actions)
    .values({
      id: aid,
      projectId: p.projectId,
      fingerprint: `community:${normalizeUrl(p.url)}`,
      kind: "community",
      problem: "community_absent",
      agent: "community",
      title: `Reply on ${p.community ?? p.platform}: ${(p.title ?? p.text ?? "").slice(0, 90)}`,
      why: p.citedByAi ? `AI answers cite this thread ${p.citedByAi} times.` : p.intent === "asking_for_recommendation" ? "The author is asking for a recommendation in your category." : "A relevant conversation in your category.",
      details: p.replyDraft ? ["A reply draft is ready on the Social page."] : [],
      impact: p.citedByAi ? "high" : "medium",
      effort: "small",
      score: 10 + p.citedByAi * 6 + (p.intent === "asking_for_recommendation" ? 8 : 0),
      rank: 0,
      targetUrl: p.url,
      draft: p.replyDraft,
      threadState: "open",
      evidence: { answerIds: [], citationIds: [], urls: [p.url] },
      completionToken: randomHex(16),
    })
    .onConflictDoNothing();
  await rerank(p.projectId);
  return aid;
}

export async function runDueMonitors() {
  const db = await getDb();
  const due = await db.select({ id: s.socialMonitors.id }).from(s.socialMonitors).where(and(eq(s.socialMonitors.status, "active"), sql`${s.socialMonitors.lastRunAt} is null or ${s.socialMonitors.lastRunAt} < now() - interval '6 hours'`));
  const { enqueue } = await import("@/lib/jobs/queue");
  for (const m of due) await enqueue("social", { monitorId: m.id }, { maxAttempts: 1 });
}
