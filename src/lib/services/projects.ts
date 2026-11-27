import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { BrandFact, Cadence, PlatformId } from "@/db/schema";
import { id } from "@/lib/ids";
import { cleanDomain } from "@/lib/analyzer/urls";
import { addPrompts, rescorePrompts, type NewPrompt } from "./prompts";
import { reanalyzeProject } from "@/lib/analyzer";
import { DEMO_BRAND, DEMO_COMPETITORS, DEMO_FACTS, DEMO_PROMPTS } from "@/lib/demo/world";
import { demoAnswer } from "@/lib/providers/demo";
import { ANALYZER_VERSION, analyzeAnswer } from "@/lib/analyzer";
import { CADENCE_DAYS } from "@/lib/plans";
import { platformConfigured } from "@/lib/platforms";

export type NewProject = {
  workspaceId: string;
  name: string;
  domain: string;
  market: string;
  locale: string;
  description?: string;
  audience?: string;
  category?: string;
  aliases?: string[];
  products?: string[];
  facts?: BrandFact[];
  competitors: { name: string; domain?: string }[];
  prompts: NewPrompt[];
  platforms?: PlatformId[];
  cadence?: Cadence;
  isDemo?: boolean;
};

export async function createProject(p: NewProject) {
  const db = await getDb();
  const pid = id("prj");
  const [ws] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, p.workspaceId));
  const platforms = p.platforms ?? ws.plan.platforms.concat(ws.plan.claudeAddon ? ["claude"] : []);
  await db.transaction(async (tx) => {
    await tx.insert(s.projects).values({
      id: pid,
      workspaceId: p.workspaceId,
      name: p.name,
      domain: cleanDomain(p.domain),
      market: p.market,
      locale: p.locale,
      description: p.description ?? null,
      platforms,
      cadence: p.cadence ?? ws.plan.cadence,
      isDemo: !!p.isDemo,
      setupState: "setup",
    });
    await tx.insert(s.brands).values({
      projectId: pid,
      name: p.name,
      aliases: p.aliases ?? [],
      products: p.products ?? [],
      facts: p.facts ?? [],
      positioning: p.description ?? null,
      audience: p.audience ?? null,
      category: p.category?.trim() || null,
    });
    const seen = new Set<string>();
    for (const c of p.competitors) {
      const name = c.name.trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      await tx.insert(s.competitors).values({ id: id("cmp"), projectId: pid, name, domain: c.domain ? cleanDomain(c.domain) : null, status: "tracked", source: "onboarding" });
    }
  });
  if (p.prompts.length) await addPrompts(pid, p.prompts);
  if (p.prompts.some((x) => x.scope === "category") && !p.isDemo) {
    const { measureDemand } = await import("./category");
    await measureDemand(pid).catch((e) => console.warn("[demand]", (e as Error).message));
  }
  return pid;
}

export async function connectedPlatforms(platforms: PlatformId[]) {
  return platforms.filter((x) => platformConfigured(x));
}

// The sample workspace: a fictional company with five weekly scans of
// generated answers, so every screen can be explored before any API key is set.
export async function createDemoProject(workspaceId: string) {
  const db = await getDb();
  const pid = await createProject({
    workspaceId,
    name: DEMO_BRAND.name,
    domain: DEMO_BRAND.domain,
    market: "United States",
    locale: "en-US",
    description: "Invoicing and payments for freelancers and small studios",
    audience: "Solo freelancers and studios of up to ten people in the US",
    category: "invoicing software",
    aliases: DEMO_BRAND.aliases,
    products: DEMO_BRAND.products,
    facts: DEMO_FACTS,
    competitors: DEMO_COMPETITORS.map((c) => ({ name: c.name, domain: c.domain })),
    prompts: DEMO_PROMPTS.map((p) => ({ text: p.text, topic: p.topic, persona: p.persona, intent: p.intent, source: "suggested", scope: p.scope, keyword: p.keyword, demand: p.demand })),
    platforms: ["chatgpt", "gemini", "perplexity", "google_ai_overview"],
    cadence: "weekly",
    isDemo: true,
  });
  await db.update(s.brands).set({ tone: "Plain and practical. Short sentences. No hype.", contentStyle: "Answer the buyer's question in the first two sentences. Numbers about Ledgerline come from the facts sheet only." }).where(eq(s.brands.projectId, pid));

  const prompts = await db.select().from(s.prompts).where(eq(s.prompts.projectId, pid));
  const platforms: PlatformId[] = ["chatgpt", "gemini", "perplexity", "google_ai_overview"];
  const now = Date.now();
  for (let week = 4; week >= 0; week--) {
    const at = new Date(now - week * 7 * 86_400_000 - 3_600_000);
    const runId = id("run");
    const rows: (typeof s.answers.$inferInsert)[] = [];
    for (const p of prompts) {
      const [pv] = await db.select().from(s.promptVersions).where(eq(s.promptVersions.id, p.currentVersionId!));
      for (const platform of platforms) {
        // One sample call in 40 fails, so failure handling is visible
        const failed = (p.id.charCodeAt(5) + platform.length + week) % 40 === 0;
        const r = demoAnswer(platform, pv.text, at);
        rows.push({
          id: id("ans"),
          runId,
          projectId: pid,
          promptId: p.id,
          promptVersionId: pv.id,
          platform,
          repetition: 1,
          status: failed ? "failed" : r.citations.length ? "succeeded" : "succeeded_no_citations",
          text: failed ? null : r.text,
          raw: failed ? null : { response: r.raw, _citations: r.citations },
          error: failed ? "Sample failure: provider timed out after 3 retries" : null,
          searchPerformed: failed ? null : true,
          model: "demo-sample",
          attempts: failed ? 4 : 1,
          latencyMs: 2000 + ((p.id.charCodeAt(6) * 37) % 9000),
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
          observedAt: at,
        });
      }
    }
    const failedN = rows.filter((r) => r.status === "failed").length;
    await db.insert(s.visibilityRuns).values({
      id: runId,
      projectId: pid,
      trigger: week === 4 ? "onboarding" : "schedule",
      status: failedN ? "partial" : "complete",
      platforms,
      promptVersionIds: prompts.map((p) => p.currentVersionId!),
      settings: { repetitions: 1, models: Object.fromEntries(platforms.map((x) => [x, "demo-sample"])), analyzerVersion: ANALYZER_VERSION, locale: "en-US" },
      expectedTotal: rows.length,
      startedAt: at,
      finishedAt: new Date(at.getTime() + 9 * 60_000),
      createdAt: at,
    });
    await db.insert(s.answers).values(rows);
    for (const r of rows) if (r.status !== "failed") await analyzeAnswer(r.id!);
  }
  const last = new Date(now - 3_600_000);
  await db
    .update(s.projects)
    .set({ setupState: "active", lastScanAt: last, nextScanAt: new Date(last.getTime() + (CADENCE_DAYS.weekly ?? 7) * 86_400_000) })
    .where(eq(s.projects.id, pid));
  const { seedDemoExtras } = await import("@/lib/demo/extras");
  await seedDemoExtras(pid, workspaceId);
  const { startResearch } = await import("@/lib/research");
  await startResearch(pid, "first_scan");
  return pid;
}

export async function updateBrand(projectId: string, patch: Partial<typeof s.brands.$inferInsert>) {
  const db = await getDb();
  const [b] = await db.select().from(s.brands).where(eq(s.brands.projectId, projectId));
  await db.update(s.brands).set({ ...patch, version: b.version + 1, updatedAt: new Date() }).where(eq(s.brands.projectId, projectId));
  if (patch.name) await db.update(s.projects).set({ name: patch.name }).where(eq(s.projects.id, projectId));
  if (patch.name || patch.aliases || patch.products || patch.exclusions || patch.notConfusedWith) {
    await rescorePrompts(projectId);
    await reanalyzeProject(projectId);
  }
}

export async function setCompetitor(projectId: string, input: { name: string; domain?: string | null; aliases?: string[]; status: "tracked" | "excluded" | "suggested" }) {
  const db = await getDb();
  const name = input.name.trim();
  const [existing] = await db.select().from(s.competitors).where(and(eq(s.competitors.projectId, projectId), eq(s.competitors.name, name)));
  if (existing) {
    await db
      .update(s.competitors)
      .set({ status: input.status, domain: input.domain !== undefined ? (input.domain ? cleanDomain(input.domain) : null) : existing.domain, aliases: input.aliases ?? existing.aliases })
      .where(eq(s.competitors.id, existing.id));
  } else {
    await db.insert(s.competitors).values({ id: id("cmp"), projectId, name, domain: input.domain ? cleanDomain(input.domain) : null, aliases: input.aliases ?? [], status: input.status, source: "user" });
  }
  await db.update(s.brands).set({ competitorsPinnedAt: new Date() }).where(eq(s.brands.projectId, projectId));
  // Matching changes from the next scan; re-run the analyzer on stored answers now (no API cost)
  await rescorePrompts(projectId);
  await reanalyzeProject(projectId);
}
