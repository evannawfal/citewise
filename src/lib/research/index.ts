import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import type { ActionEvidence, ActionKind, ActionProblem, Intent, PlatformId, ResearchAgent, ResearchReport, TechnicalCheck } from "@/db/schema";
import { id, randomHex } from "@/lib/ids";
import { loadProjectContext, type ProjectContext } from "@/lib/data/context";
import { enqueue } from "@/lib/jobs/queue";
import { llmAvailable, llmJson } from "@/lib/llm";
import { notify } from "@/lib/notify";
import * as credits from "@/lib/credits";
import { CREDIT_COSTS } from "@/lib/plans";
import { platformInfo } from "@/lib/platforms";
import { sentenceAround } from "@/lib/analyzer/match";
import { normalizeUrl } from "@/lib/analyzer/urls";
import { auditSite, demoAudit } from "./technical";
import { fetchPage } from "./fetchpage";

export class ResearchConflictError extends Error {}

export async function researchState(projectId: string) {
  const db = await getDb();
  const runs = await db.select().from(s.researchRuns).where(eq(s.researchRuns.projectId, projectId)).orderBy(desc(s.researchRuns.createdAt)).limit(5);
  const running = runs.find((r) => r.status === "queued" || r.status === "running") ?? null;
  const lastSucceeded = runs.find((r) => r.status === "succeeded") ?? null;
  const [scan] = await db
    .select({ id: s.visibilityRuns.id })
    .from(s.visibilityRuns)
    .where(and(eq(s.visibilityRuns.projectId, projectId), inArray(s.visibilityRuns.status, ["complete", "partial"])))
    .limit(1);
  const cost = lastSucceeded ? CREDIT_COSTS.research_rerun : 0;
  return { running, last: runs[0] ?? null, lastSucceeded, cost, canRun: !running && !!scan, hasScan: !!scan };
}

export async function startResearch(projectId: string, trigger: "first_scan" | "manual" | "api") {
  const db = await getDb();
  const st = await researchState(projectId);
  if (st.running) throw new ResearchConflictError("Research is already running.");
  if (!st.hasScan && trigger !== "first_scan") throw new ResearchConflictError("Research needs at least one finished scan.");
  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, projectId));
  if (st.cost) await credits.ensure(project.workspaceId, st.cost);
  const rid = id("rsr");
  await db.insert(s.researchRuns).values({ id: rid, projectId, status: "queued", trigger, creditsHeld: st.cost, stage: "Queued" });
  await enqueue("research", { researchRunId: rid }, { maxAttempts: 1 });
  return rid;
}

type Proposal = {
  fingerprint: string;
  kind: ActionKind;
  problem: ActionProblem;
  title: string;
  why: string;
  details: string[];
  score: number;
  effort: "small" | "medium" | "large";
  targetUrl?: string | null;
  topic?: string | null;
  promptIds: string[];
  evidence: ActionEvidence;
  context?: string; // extra material for the model when refining
  category?: string; // the agent's own finding type (Gaps, Comparisons, Review sites...)
  threadState?: "open" | "answered" | "closed";
};

// Research is five agents, each reading the same evidence for one kind of
// work, then one ranking over all of them.
export const AGENTS: { id: ResearchAgent; label: string; kind: ActionKind[] }[] = [
  { id: "new_pages", label: "New pages", kind: ["new_page"] },
  { id: "page_edits", label: "Page edits", kind: ["page_edit"] },
  { id: "technical", label: "Technical", kind: ["technical"] },
  { id: "outreach", label: "Outreach", kind: ["outreach"] },
  { id: "community", label: "Community", kind: ["community"] },
];
const agentOf = (k: ActionKind): ResearchAgent => AGENTS.find((a) => a.kind.includes(k))!.id;

const INTENT_WEIGHT: Record<Intent, number> = { purchase: 1, comparison: 0.9, alternatives: 0.9, use_case: 0.8, awareness: 0.55 };
const EFFORT_DIV = { small: 1, medium: 1.4, large: 2 };
const impactOf = (score: number) => (score >= 45 ? "high" : score >= 20 ? "medium" : "low");

async function setStage(rid: string, stage: string) {
  const db = await getDb();
  await db.update(s.researchRuns).set({ stage }).where(eq(s.researchRuns.id, rid));
}

export async function runResearch(rid: string) {
  const db = await getDb();
  const [run] = await db.select().from(s.researchRuns).where(eq(s.researchRuns.id, rid));
  // A run left "running" is picked up again when its job was recovered from
  // a worker that stopped mid-run (a function timeout, a restart)
  if (!run || (run.status !== "queued" && run.status !== "running")) return;
  await db.update(s.researchRuns).set({ status: "running", startedAt: new Date(), stage: "Reading the answers" }).where(eq(s.researchRuns.id, rid));
  const ctx = await loadProjectContext(run.projectId);
  try {
    const report = await research(rid, ctx);
    if (run.creditsHeld) await credits.charge(ctx.project.workspaceId, run.creditsHeld, "Research again", rid);
    await db.update(s.researchRuns).set({ status: "succeeded", report, finishedAt: new Date(), stage: "Done" }).where(eq(s.researchRuns.id, rid));
    await notify({
      workspaceId: ctx.project.workspaceId,
      projectId: ctx.project.id,
      category: "action_required",
      eventType: "geo.plan.ready",
      title: "Your plan is ready",
      message: `Research read ${report.answersRead} answers and proposed ${report.actionsProposed} actions.`,
      href: `/p/${ctx.project.id}/plan`,
    });
    // After the first run, draft the top new pages once (from plan credits)
    if (run.trigger === "first_scan" && llmAvailable() && !ctx.project.isDemo) {
      const top = await db
        .select()
        .from(s.actions)
        .where(and(eq(s.actions.projectId, ctx.project.id), eq(s.actions.kind, "new_page"), eq(s.actions.status, "suggested")))
        .orderBy(s.actions.rank)
        .limit(Number(process.env.AUTO_DRAFTS ?? 3));
      const { executeAction } = await import("@/lib/actions/execute");
      for (const a of top) await executeAction(a.id, { mode: "agent", actor: "jam", auto: true }).catch((e) => console.warn("[research] auto-draft skipped:", e.message));
    }
  } catch (e) {
    console.error("[research] failed", e);
    await db.update(s.researchRuns).set({ status: "failed", error: (e as Error).message, finishedAt: new Date(), stage: "Failed" }).where(eq(s.researchRuns.id, rid));
    await notify({ workspaceId: ctx.project.workspaceId, projectId: ctx.project.id, category: "error", eventType: "geo.research.failed", title: "Research failed", message: (e as Error).message.slice(0, 300), href: `/p/${ctx.project.id}/plan` });
  }
}

async function research(rid: string, ctx: ProjectContext): Promise<ResearchReport> {
  const db = await getDb();
  const projectId = ctx.project.id;
  seenTitles.clear();
  const since = new Date(Date.now() - 30 * 86_400_000);
  const rows = await db
    .select({ a: s.answers, p: s.prompts, text: s.promptVersions.text })
    .from(s.answers)
    .innerJoin(s.prompts, eq(s.prompts.id, s.answers.promptId))
    .innerJoin(s.promptVersions, eq(s.promptVersions.id, s.answers.promptVersionId))
    .where(and(eq(s.answers.projectId, projectId), gte(s.answers.observedAt, since), inArray(s.answers.status, ["succeeded", "succeeded_no_citations"])));
  const ids = rows.map((r) => r.a.id);
  const mentions = ids.length ? await db.select().from(s.mentions).where(inArray(s.mentions.answerId, ids)) : [];
  const cites = ids.length ? await db.select().from(s.citations).where(inArray(s.citations.answerId, ids)) : [];
  const mBy = new Map<string, typeof mentions>();
  for (const m of mentions) if (m.reviewerStance !== "not_a_mention") (mBy.get(m.answerId) ?? mBy.set(m.answerId, []).get(m.answerId)!).push(m);
  const cBy = new Map<string, typeof cites>();
  for (const c of cites) (cBy.get(c.answerId) ?? cBy.set(c.answerId, []).get(c.answerId)!).push(c);
  const scored = rows.filter((r) => r.p.scored);

  const proposals: Proposal[] = [];
  const brandIn = (aid: string) => (mBy.get(aid) ?? []).some((m) => m.isBrand);

  // --- Question gaps and low rank, per prompt ------------------------------
  const byPrompt = new Map<string, typeof scored>();
  for (const r of scored) (byPrompt.get(r.p.id) ?? byPrompt.set(r.p.id, []).get(r.p.id)!).push(r);
  for (const [pid, rs] of byPrompt) {
    const n = rs.length;
    const promptText = rs[0].text;
    const intentW = INTENT_WEIGHT[rs[0].p.intent];
    const confidence = Math.min(1, n / 3);
    const brandN = rs.filter((r) => brandIn(r.a.id)).length;
    const compCounts = new Map<string, number>();
    for (const r of rs) for (const m of mBy.get(r.a.id) ?? []) if (!m.isBrand) compCounts.set(m.companyKey, (compCounts.get(m.companyKey) ?? 0) + 1);
    const leader = [...compCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    const rivalCited = rs.filter((r) => (cBy.get(r.a.id) ?? []).some((c) => c.sourceType === "competitor")).length;
    const ownCited = rs.filter((r) => (cBy.get(r.a.id) ?? []).some((c) => c.sourceType === "owned")).length;
    const evidenceAnswers = rs.map((r) => r.a.id).slice(0, 12);
    const snippets = rs
      .slice(0, 4)
      .flatMap((r) => (mBy.get(r.a.id) ?? []).filter((m) => !m.isBrand).slice(0, 2).map((m) => sentenceAround(r.a.text ?? "", m.charStart, m.charEnd).text))
      .slice(0, 6);
    const citedUrls = [...new Set(rs.flatMap((r) => (cBy.get(r.a.id) ?? []).map((c) => c.url)))].slice(0, 8);

    // Question gap: a competitor is named in most answers to this question
    // and the brand in at most one in five (with one scan of three
    // repetitions this is the "2 of 3 and none" rule).
    if (leader && leader[1] * 2 > n && brandN * 5 <= n) {
      const gap = (leader[1] - brandN) / n;
      const score = gap * intentW * confidence * 100 / EFFORT_DIV.medium;
      proposals.push({
        fingerprint: `list_absent:${pid}`,
        category: "Gaps",
        kind: "new_page",
        problem: ownCited ? "list_absent" : "missing_page",
        title: `Publish a page that answers "${promptText}"`,
        why: `${ctx.nameOf(leader[0])} is named in ${leader[1]} of ${n} answers to this question; ${ctx.brand.name} in ${brandN === 0 ? "none" : `only ${brandN}`}.`,
        details: [`Answers cite ${citedUrls.length} sources here; none is a page on ${ctx.ownedDomain}.`, ...snippets.slice(0, 2).map((x) => `Answers say: "${x.slice(0, 200)}"`)],
        score,
        effort: "medium",
        topic: rs[0].p.topic,
        promptIds: [pid],
        evidence: { answerIds: evidenceAnswers, citationIds: [], urls: citedUrls },
        context: snippets.join("\n"),
      });
    } else if (brandN > 0) {
      const ranks = rs.flatMap((r) => (mBy.get(r.a.id) ?? []).filter((m) => m.isBrand && m.listRank != null).map((m) => m.listRank!));
      const avg = ranks.length ? ranks.reduce((a, b) => a + b, 0) / ranks.length : null;
      if (avg != null && avg >= 3 && leader) {
        const score = Math.min(1, (avg - 1) / 5) * intentW * confidence * 70 / EFFORT_DIV.small;
        const target = rs.flatMap((r) => (cBy.get(r.a.id) ?? []).filter((c) => c.sourceType === "owned")).map((c) => c.url)[0] ?? `https://${ctx.ownedDomain}/`;
        proposals.push({
          fingerprint: `list_low_rank:${pid}`,
          category: "Positioning",
          kind: "page_edit",
          problem: "list_low_rank",
          title: `Move up for "${promptText}"`,
          why: `${ctx.brand.name} is listed at position ${avg.toFixed(1)} on average; ${ctx.nameOf(leader[0])} is usually listed first.`,
          details: [`${ctx.brand.name} is named in ${brandN} of ${n} answers.`, ...snippets.slice(0, 2).map((x) => `How the leader is described: "${x.slice(0, 200)}"`)],
          score,
          effort: "small",
          targetUrl: target,
          topic: rs[0].p.topic,
          promptIds: [pid],
          evidence: { answerIds: evidenceAnswers, citationIds: [], urls: citedUrls },
          context: snippets.join("\n"),
        });
      }
    }
    if (rivalCited * 2 > n && ownCited === 0) {
      const rivalCites = rs.flatMap((r) => (cBy.get(r.a.id) ?? []).filter((c) => c.sourceType === "competitor"));
      const topUrl = mostCommon(rivalCites.map((c) => c.url));
      const score = (rivalCited / n) * intentW * confidence * 80 / EFFORT_DIV.medium;
      proposals.push({
        fingerprint: `page_read_rival_won:${pid}`,
        category: "Missing claims",
        kind: "page_edit",
        problem: "page_read_rival_won",
        title: `Cover what the cited rival page covers for "${promptText}"`,
        why: `Competitor pages are cited in ${rivalCited} of ${n} answers to this question and no ${ctx.ownedDomain} page is cited.`,
        details: [`Most cited rival page: ${topUrl}`],
        score,
        effort: "medium",
        targetUrl: null,
        topic: rs[0].p.topic,
        promptIds: [pid],
        evidence: { answerIds: evidenceAnswers, citationIds: rivalCites.map((c) => c.id).slice(0, 12), urls: [topUrl] },
        context: topUrl,
      });
    }
  }

  // --- Comparisons: where buyers compare and a rival leads, a head-to-head
  // page is the page assistants quote for that question
  const compLead = new Map<string, { n: number; promptIds: Set<string>; answerIds: string[] }>();
  for (const r of scored.filter((x) => x.p.intent === "comparison" || x.p.intent === "alternatives")) {
    for (const m of mBy.get(r.a.id) ?? []) {
      if (m.isBrand) continue;
      const cur = compLead.get(m.companyKey) ?? { n: 0, promptIds: new Set<string>(), answerIds: [] };
      cur.n++;
      cur.promptIds.add(r.p.id);
      cur.answerIds.push(r.a.id);
      compLead.set(m.companyKey, cur);
    }
  }
  for (const [key, v] of [...compLead.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 3)) {
    if (v.n < 3) continue;
    const rival = ctx.nameOf(key);
    proposals.push({
      fingerprint: `comparison:${key}`,
      category: "Comparisons",
      kind: "new_page",
      problem: "missing_page",
      title: `Publish "${ctx.brand.name} vs ${rival}"`,
      why: `${rival} is named in ${v.n} answers to comparison and alternatives questions. A fair head-to-head page is what assistants quote for these.`,
      details: [`Cover who each is for, pricing, the features buyers ask about, and switching. Use only checkable facts about ${rival}.`],
      score: Math.min(55, 12 + v.n * 2.5),
      effort: "medium",
      promptIds: [...v.promptIds].slice(0, 6),
      evidence: { answerIds: v.answerIds.slice(0, 12), citationIds: [], urls: [] },
    });
  }

  // --- Engine gaps --------------------------------------------------------
  const byPlatform = new Map<PlatformId, typeof scored>();
  for (const r of scored) (byPlatform.get(r.a.platform) ?? byPlatform.set(r.a.platform, []).get(r.a.platform)!).push(r);
  const platRates = [...byPlatform.entries()].filter(([, rs]) => rs.length >= 6).map(([p, rs]) => ({ p, rate: rs.filter((r) => brandIn(r.a.id)).length / rs.length, rs }));
  if (platRates.length >= 2) {
    const best = platRates.reduce((a, b) => (b.rate > a.rate ? b : a));
    for (const w of platRates) {
      if (best.rate - w.rate >= 0.3 && w.rate < 0.25) {
        const domains = topDomains(w.rs.flatMap((r) => cBy.get(r.a.id) ?? []), 4);
        proposals.push({
          fingerprint: `engine_gap:${w.p}`,
          kind: "page_edit",
          problem: "engine_gap",
          title: `Close the ${platformInfo(w.p).label} gap`,
          why: `${ctx.brand.name} is named in ${pct(w.rate)} of ${platformInfo(w.p).label} answers but ${pct(best.rate)} on ${platformInfo(best.p).label}.`,
          details: [`${platformInfo(w.p).label} cites ${domains.map((d) => `${d.domain} (${d.n})`).join(", ") || "few sources"} for these questions.`, "Check that these pages are reachable by this engine's crawler and that the sources it trusts mention you."],
          score: (best.rate - w.rate) * 60,
          effort: "medium",
          promptIds: [],
          evidence: { answerIds: w.rs.map((r) => r.a.id).slice(0, 12), citationIds: [], urls: domains.map((d) => `https://${d.domain}`) },
        });
      }
    }
  }

  // --- Outreach and community: third-party pages cited without the brand --
  // A company's own site is never an outreach target, tracked or not.
  const companyLabels = new Set(ctx.competitors.map((c) => c.name.toLowerCase().replace(/[^a-z0-9]/g, "")));
  const isCompanySite = (domain: string) => companyLabels.has(domain.split(".")[0].replace(/[^a-z0-9]/g, ""));
  const third = cites.filter((c) => ["review", "editorial", "community", "social"].includes(c.sourceType) && !isCompanySite(c.domain));
  // Review sites are worked as a whole (get reviewed there); lists, articles
  // and threads are worked one page at a time.
  const groups = new Map<string, typeof third>();
  for (const c of third) {
    const key = c.sourceType === "review" ? `domain:${c.domain}` : c.normalizedUrl;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(c);
  }
  for (const [key, cs] of groups) {
    const answersCiting = [...new Set(cs.map((c) => c.answerId))];
    const without = answersCiting.filter((a) => !brandIn(a));
    if (!without.length) continue;
    const type = cs[0].sourceType;
    const community = type === "community";
    if (!community && without.length < 2) continue;
    const promptIds = [...new Set(rows.filter((r) => without.includes(r.a.id)).map((r) => r.p.id))];
    const urls = [...new Set(cs.map((c) => c.url))];
    proposals.push({
      fingerprint: `${community ? "community" : "outreach"}:${key}`,
      category: community ? (cs[0].domain.includes("reddit") ? "Reddit" : /stackexchange|stackoverflow|quora/.test(cs[0].domain) ? "Q&A" : "Forums") : type === "review" ? "Review sites" : /best|top|\d+ /i.test(cs[0].title ?? "") ? "Listicles" : "Roundups",
      kind: community ? "community" : "outreach",
      problem: community ? "community_absent" : "list_absent",
      title: community
        ? `Join the thread: ${threadLabel(cs[0].url, cs[0].title ?? cs[0].domain)}`
        : type === "review"
          ? `Get reviewed on ${cs[0].domain}`
          : `Get included in "${cs[0].title ?? cs[0].domain}" (${cs[0].domain})`,
      why:
        type === "review"
          ? `${cs[0].domain} pages are cited in ${answersCiting.length} answers, ${without.length} of which do not name ${ctx.brand.name}.`
          : `This page is cited in ${answersCiting.length} answers, ${without.length} of which do not name ${ctx.brand.name}.`,
      details: [
        community
          ? "Answer as a person from your team, disclose the affiliation and lead with help rather than a pitch."
          : type === "review"
            ? `Claim or complete your profile and ask recent customers for reviews. Pages cited: ${urls.slice(0, 3).join(", ")}`
            : "Pitch the author or editor with a short, specific reason to include you and proof of it.",
      ],
      // A single thread is a small win; a review site or list cited across
      // many answers is a large one.
      score: community ? Math.min(30, 6 + without.length * 3) : Math.min(60, without.length * 4),
      effort: community ? "small" : "medium",
      targetUrl: cs[0].url,
      promptIds,
      evidence: { answerIds: without.slice(0, 12), citationIds: cs.map((c) => c.id).slice(0, 12), urls: urls.slice(0, 6) },
    });
  }

  // --- Wrong claims (accuracy flags) ---------------------------------------
  const flags = await db.select().from(s.accuracyFlags).where(and(eq(s.accuracyFlags.projectId, projectId), inArray(s.accuracyFlags.status, ["open", "confirmed"])));
  const flagsByCat = new Map<string, typeof flags>();
  for (const f of flags) (flagsByCat.get(f.category) ?? flagsByCat.set(f.category, []).get(f.category)!).push(f);
  for (const [cat, fs] of flagsByCat) {
    proposals.push({
      fingerprint: `wrong_claim:${cat}`,
      category: "Wrong facts",
      kind: "page_edit",
      problem: "wrong_claim",
      title: `Correct what AI says about your ${cat}`,
      why: `${fs.length} answer${fs.length === 1 ? "" : "s"} state ${cat} details that disagree with your brand facts.`,
      details: fs.slice(0, 3).map((f) => `Said: "${f.claim.slice(0, 180)}"${f.expected ? `. Fact: ${f.expected}` : ""}`),
      score: Math.min(70, 25 + fs.length * 8) * (fs.some((f) => f.status === "confirmed") ? 1.2 : 1),
      effort: "small",
      targetUrl: cat === "pricing" ? `https://${ctx.ownedDomain}/pricing` : `https://${ctx.ownedDomain}/`,
      promptIds: [...new Set(rows.filter((r) => fs.some((f) => f.answerId === r.a.id)).map((r) => r.p.id))],
      evidence: { answerIds: fs.map((f) => f.answerId).slice(0, 12), citationIds: [], urls: [] },
    });
  }

  // --- Technical audit and pages -------------------------------------------
  await setStage(rid, "Opening the pages AI cites");
  const ownedCited = cites.filter((c) => c.sourceType === "owned").map((c) => c.url);
  const audit = ctx.project.isDemo ? demoAudit(ctx.ownedDomain) : await auditSite(ctx.ownedDomain, ownedCited.map((u) => safePath(u)).filter(Boolean) as string[]);
  await recordPages(ctx, audit.sitemapUrls, ownedCited, audit.home);
  const TECH_SCORE: Record<string, number> = { robots: 70, render: 65, indexable: 75, http: 70, schema: 35, sitemap: 30, llms_txt: 18, canonical: 20, speed: 25, home: 60 };
  for (const c of audit.checks.filter((c) => c.status === "fix")) {
    proposals.push({
      fingerprint: `tech:${c.id}`,
      category: c.label,
      kind: "technical",
      problem: "technical_defect",
      title: techTitle(c),
      why: c.detail,
      details: [techAdvice(c)],
      score: TECH_SCORE[c.id] ?? 25,
      effort: "small",
      targetUrl: c.url ?? null,
      promptIds: [],
      evidence: { answerIds: [], citationIds: [], urls: c.url ? [c.url] : [] },
    });
  }

  // --- Community agent: is each thread still open, and did anyone from the
  // company already answer?
  await setStage(rid, "Checking threads");
  if (!ctx.project.isDemo) {
    for (const p of proposals.filter((x) => x.kind === "community" && isRedditUrl(x.targetUrl)).slice(0, 12)) {
      p.threadState = await redditThreadState(p.targetUrl!, [ctx.brand.name, ...ctx.brand.aliases]).catch(() => undefined);
      if (p.threadState === "answered") p.score *= 0.4;
      if (p.threadState === "closed") p.score *= 0.2;
    }
  } else for (const p of proposals.filter((x) => x.kind === "community")) p.threadState = "open";

  // --- Model pass: sharper titles, missing claims from cited pages --------
  await setStage(rid, "Ranking the work");
  if (llmAvailable() && !ctx.project.isDemo) await refineWithModel(ctx, proposals);

  // Focus weighting: work that mentions the focus ranks higher
  if (ctx.project.focus) {
    const f = ctx.project.focus.toLowerCase();
    for (const p of proposals) if ((p.title + p.why + (p.topic ?? "")).toLowerCase().includes(f)) p.score *= 1.35;
  }

  const saved = await persistPlan(rid, ctx, proposals);

  const topicStats = [...new Set(scored.map((r) => r.p.topic))].map((topic) => {
    const rs = scored.filter((r) => r.p.topic === topic);
    const counts = new Map<string, number>();
    for (const r of rs) for (const m of mBy.get(r.a.id) ?? []) if (!m.isBrand) counts.set(m.companyKey, (counts.get(m.companyKey) ?? 0) + 1);
    const lead = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return { topic, answers: rs.length, brandRate: rs.length ? rs.filter((r) => brandIn(r.a.id)).length / rs.length : 0, leader: lead ? ctx.nameOf(lead[0]) : null, leaderRate: lead ? lead[1] / rs.length : 0 };
  });

  const ranked = [...proposals].sort((a, b) => b.score - a.score).slice(0, Number(process.env.PLAN_MAX_ACTIONS ?? 40));
  const agents = AGENTS.map((ag) => {
    const mine = ranked.filter((p) => agentOf(p.kind) === ag.id);
    const categories: Record<string, number> = {};
    for (const p of mine) categories[p.category ?? "Other"] = (categories[p.category ?? "Other"] ?? 0) + 1;
    const notes: string[] = [];
    if (ag.id === "technical") notes.push(`${audit.checks.filter((c) => c.status === "fine").length} checks fine, ${audit.checks.filter((c) => c.status === "fix").length} to fix`);
    if (ag.id === "community") {
      const st = mine.filter((p) => p.threadState);
      if (st.length) notes.push(`${st.filter((p) => p.threadState === "open").length} open, ${st.filter((p) => p.threadState === "answered").length} already answered, ${st.filter((p) => p.threadState === "closed").length} closed`);
    }
    return { id: ag.id, label: ag.label, findings: mine.length, categories, notes };
  });

  return {
    agents,
    answersRead: rows.length,
    actionsProposed: saved,
    technical: audit.checks,
    topics: topicStats,
    notes: [
      `Read ${rows.length} answers from the last 30 days (${scored.length} to unbranded questions).`,
      ctx.project.isDemo ? "Sample workspace: the site audit uses sample results." : `Audited ${ctx.ownedDomain} as CitewiseBot, following robots.txt.`,
      llmAvailable() && !ctx.project.isDemo ? "Titles and missing-claim details were refined by the analysis model; gaps and ranks come from the rules above." : "Rule-based research: no analysis model was used.",
    ],
  };
}

const RefineOut = z.object({
  actions: z.array(z.object({ fingerprint: z.string(), title: z.string(), why: z.string(), details: z.array(z.string()) })),
});

async function refineWithModel(ctx: ProjectContext, proposals: Proposal[]) {
  const content = proposals.filter((p) => p.kind === "new_page" || p.kind === "page_edit").sort((a, b) => b.score - a.score).slice(0, 12);
  if (!content.length) return;
  // Read up to three cited rival pages so missing claims are specific
  const pageNotes: string[] = [];
  for (const p of content.filter((p) => p.problem === "page_read_rival_won").slice(0, 3)) {
    const url = p.evidence.urls[0];
    if (!url) continue;
    try {
      const page = await fetchPage(url);
      if (!("blocked" in page)) pageNotes.push(`[${p.fingerprint}] Cited rival page ${url}\nTitle: ${page.title}\nHeadings: ${page.headings.slice(0, 25).join(" | ")}\nText: ${page.text.slice(0, 3000)}`);
    } catch {
      /* unreachable pages are skipped */
    }
  }
  try {
    const out = await llmJson({
      name: "plan_refinement",
      tier: "smart",
      effort: "medium",
      system:
        "You turn AI-visibility gaps into concrete marketing work items. Keep every claim tied to the evidence given; do not invent statistics, customers or features. " +
        "Titles are short imperative phrases naming the page or change (for example 'Write \"Ledgerline vs Fernbill for agencies\"' or 'Pricing: say ACH fees are 0.8%'). " +
        "Details are 2-4 specific bullets: what the page must cover, which claims are missing compared with what AI cites, and what to verify before publishing.",
      user: [
        `Brand: ${ctx.brand.name} (${ctx.ownedDomain}). ${ctx.brand.positioning ?? ctx.project.description ?? ""}`,
        `Audience: ${ctx.brand.audience ?? "not set"}`,
        `Brand facts:\n${ctx.brand.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "(none)"}`,
        `Work items (keep each fingerprint exactly):\n${content.map((p) => `- ${p.fingerprint} | ${p.kind} | ${p.title} | ${p.why} | ${p.details.join(" / ")} | context: ${(p.context ?? "").slice(0, 600)}`).join("\n")}`,
        pageNotes.length ? `Pages read:\n${pageNotes.join("\n\n")}` : "",
      ].join("\n\n"),
      schema: RefineOut,
      projectId: ctx.project.id,
    });
    for (const r of out.actions) {
      const p = content.find((x) => x.fingerprint === r.fingerprint);
      if (!p) continue;
      p.title = r.title.slice(0, 160);
      p.why = r.why;
      p.details = r.details.slice(0, 5);
    }
  } catch (e) {
    console.warn("[research] refinement skipped:", (e as Error).message);
  }
}

async function persistPlan(rid: string, ctx: ProjectContext, proposals: Proposal[]) {
  const db = await getDb();
  const projectId = ctx.project.id;
  const existing = await db.select().from(s.actions).where(eq(s.actions.projectId, projectId));
  const byFp = new Map(existing.map((a) => [a.fingerprint, a]));
  const keep = new Set<string>();
  const sorted = [...proposals].sort((a, b) => b.score - a.score).slice(0, Number(process.env.PLAN_MAX_ACTIONS ?? 40));
  await db.transaction(async (tx) => {
    for (const p of sorted) {
      keep.add(p.fingerprint);
      const prev = byFp.get(p.fingerprint);
      const fields = {
        researchRunId: rid,
        kind: p.kind,
        problem: p.problem,
        title: p.title,
        why: p.why,
        details: p.details,
        impact: impactOf(p.score) as "high" | "medium" | "low",
        effort: p.effort,
        score: Math.round(p.score * 10) / 10,
        targetUrl: p.targetUrl ?? null,
        topic: p.topic ?? null,
        promptIds: p.promptIds,
        evidence: p.evidence,
        agent: agentOf(p.kind),
        threadState: p.threadState ?? null,
        updatedAt: new Date(),
      };
      if (!prev) {
        const aid = id("act");
        await tx.insert(s.actions).values({ id: aid, projectId, fingerprint: p.fingerprint, rank: 0, status: "suggested", completionToken: randomHex(16), ...fields });
        await tx.insert(s.actionEvents).values({ id: id("aev"), actionId: aid, kind: "proposed", actor: "research", note: p.why });
      } else if (prev.status === "suggested" || prev.status === "superseded") {
        await tx.update(s.actions).set({ ...fields, status: "suggested" }).where(eq(s.actions.id, prev.id));
      } else {
        await tx.update(s.actions).set({ evidence: p.evidence, why: p.why, score: fields.score, impact: fields.impact }).where(eq(s.actions.id, prev.id));
      }
    }
    for (const a of existing) {
      if (a.status === "suggested" && !keep.has(a.fingerprint)) {
        await tx.update(s.actions).set({ status: "superseded", updatedAt: new Date() }).where(eq(s.actions.id, a.id));
        await tx.insert(s.actionEvents).values({ id: id("aev"), actionId: a.id, kind: "superseded", actor: "research", note: "No longer supported by the latest answers" });
      }
    }
  });
  await rerank(projectId);
  return sorted.length;
}

export async function rerank(projectId: string) {
  const db = await getDb();
  const all = await db.select({ id: s.actions.id, score: s.actions.score, override: s.actions.rankOverride, status: s.actions.status }).from(s.actions).where(eq(s.actions.projectId, projectId));
  const open = all.filter((a) => a.status !== "superseded" && a.status !== "dismissed");
  open.sort((a, b) => (a.override ?? 1e9) - (b.override ?? 1e9) || b.score - a.score);
  for (let i = 0; i < open.length; i++) await db.update(s.actions).set({ rank: i + 1 }).where(eq(s.actions.id, open[i].id));
}

async function recordPages(ctx: ProjectContext, sitemapUrls: string[], citedOwned: string[], home: Awaited<ReturnType<typeof auditSite>>["home"]) {
  const db = await getDb();
  const projectId = ctx.project.id;
  const upsert = async (url: string, via: "sitemap" | "citation" | "crawl", extra: Partial<typeof s.pages.$inferInsert> = {}) => {
    const norm = normalizeUrl(url);
    const q = db.insert(s.pages).values({ id: id("pg"), projectId, url: norm, owned: true, discoveredVia: via, ...extra });
    if (Object.keys(extra).length) await q.onConflictDoUpdate({ target: [s.pages.projectId, s.pages.url], set: { ...extra } });
    else await q.onConflictDoNothing();
  };
  for (const u of sitemapUrls.slice(0, 300)) await upsert(u, "sitemap");
  for (const u of [...new Set(citedOwned)]) await upsert(u, "citation");
  if (home) {
    await upsert(home.finalUrl, "crawl", {
      title: home.title,
      httpStatus: home.status,
      wordCount: home.wordCount,
      rawTextChars: home.rawTextChars,
      canonical: home.canonical,
      indexable: !/noindex/i.test(`${home.metaRobots} ${home.xRobots}`),
      schemaTypes: home.schemaTypes,
      headings: home.headings,
      fetchedAt: new Date(),
    });
  }
  // Fetch details for the owned pages AI cites most (bounded)
  if (!ctx.project.isDemo) {
    const counts = new Map<string, number>();
    for (const u of citedOwned) counts.set(normalizeUrl(u), (counts.get(normalizeUrl(u)) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    for (const [u] of top) {
      try {
        const p = await fetchPage(u);
        if ("blocked" in p) continue;
        await upsert(u, "citation", { title: p.title, httpStatus: p.status, wordCount: p.wordCount, rawTextChars: p.rawTextChars, canonical: p.canonical, indexable: !/noindex/i.test(`${p.metaRobots} ${p.xRobots}`), schemaTypes: p.schemaTypes, headings: p.headings, fetchedAt: new Date() });
      } catch {
        /* skip */
      }
    }
  }
}

function techTitle(c: TechnicalCheck) {
  switch (c.id) {
    case "robots":
      return "Let AI crawlers read your pages";
    case "sitemap":
      return "Publish a sitemap";
    case "llms_txt":
      return "Add an llms.txt file";
    case "schema":
      return "Add structured data for your product";
    case "render":
      return "Serve page content without JavaScript";
    case "indexable":
      return "Remove noindex from the homepage";
    case "canonical":
      return "Set a canonical URL on the homepage";
    case "speed":
      return "Speed up the homepage response";
    default:
      return `Fix: ${c.label}`;
  }
}

function techAdvice(c: TechnicalCheck) {
  switch (c.id) {
    case "robots":
      return "Allow OAI-SearchBot, ChatGPT-User, Claude-SearchBot, PerplexityBot and Bingbot on public marketing and docs pages. Blocking training crawlers such as GPTBot is a separate choice.";
    case "llms_txt":
      return "A short Markdown file at /llms.txt listing your key pages with one-line descriptions. Assistants that read it get a clean map of the site.";
    case "schema":
      return "Add Organization, SoftwareApplication or Product, and FAQPage JSON-LD where the page content supports it. Validate with a structured-data tester.";
    case "render":
      return "Render the main content on the server (SSR or static generation) so crawlers that do not execute JavaScript can read it.";
    case "sitemap":
      return "List every public page in /sitemap.xml and reference it from robots.txt.";
    default:
      return c.detail;
  }
}

function mostCommon(xs: string[]) {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

function topDomains(cs: { domain: string }[], n: number) {
  const m = new Map<string, number>();
  for (const c of cs) m.set(c.domain, (m.get(c.domain) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([domain, n]) => ({ domain, n }));
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function safePath(u: string) {
  try {
    return new URL(u).pathname;
  } catch {
    return null;
  }
}

// "r/freelance: Which invoicing app do you use?", plus the thread id when two
// threads share a title, so plan rows can be told apart.
const seenTitles = new Map<string, number>();
function threadLabel(url: string, title: string) {
  const m = /reddit\.com\/r\/([^/]+)\/comments\/([^/]+)/.exec(url);
  const sub = m ? `r/${m[1]}` : "";
  const clean = title.replace(/\s*:\s*r\/\w+\s*$/i, "").trim();
  const base = sub ? `${sub}: ${clean}` : clean;
  const n = (seenTitles.get(base) ?? 0) + 1;
  seenTitles.set(base, n);
  return n > 1 ? `${base} (thread ${m?.[2] ?? n})` : base;
}

function isRedditUrl(url: string | null | undefined) {
  try {
    const h = new URL(url ?? "").hostname.toLowerCase();
    return h === "reddit.com" || h.endsWith(".reddit.com");
  } catch {
    return false;
  }
}

async function redditThreadState(url: string, names: string[]): Promise<"open" | "answered" | "closed"> {
  const { safeFetch } = await import("@/lib/net");
  const res = await safeFetch(url.replace(/\/?(\?.*)?$/, "/.json?limit=200"), { headers: { "user-agent": `CitewiseBot/1.0 (+${process.env.APP_URL ?? ""})` }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(String(res.status));
  const j = (await res.json()) as { data: { children: { data: { locked?: boolean; archived?: boolean } }[] } }[];
  const post = j[0]?.data.children[0]?.data;
  if (post?.locked || post?.archived) return "closed";
  const text = JSON.stringify(j[1] ?? {}).toLowerCase();
  return names.some((n) => n && text.includes(n.toLowerCase())) ? "answered" : "open";
}
