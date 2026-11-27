import { and, eq, ne, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Intent, Persona, PromptScope } from "@/db/schema";
import { id } from "@/lib/ids";
import { loadProjectContext, type ProjectContext } from "@/lib/data/context";
import { promptNames } from "@/lib/analyzer/match";

export class PromptError extends Error {
  constructor(message: string, public code: "cap" | "invalid" | "not_found" = "invalid") {
    super(message);
  }
}

export async function promptCap(projectId: string) {
  const db = await getDb();
  const [p] = await db.select({ ws: s.projects.workspaceId }).from(s.projects).where(eq(s.projects.id, projectId));
  const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, p.ws));
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.prompts)
    .where(and(eq(s.prompts.projectId, projectId), ne(s.prompts.status, "archived")));
  return { cap: w.plan.promptCap, occupied: Number(n), remaining: Math.max(0, w.plan.promptCap - Number(n)) };
}

function scoring(text: string, persona: Persona, ctx: ProjectContext) {
  const named = promptNames(text, ctx.matchables);
  if (persona === "branded" || (named && named.isBrand)) return { scored: false, unscoredReason: `Names ${named?.name ?? ctx.brand.name}`, persona: "branded" as Persona };
  if (persona === "competitor" || named) return { scored: false, unscoredReason: `Names ${named?.name ?? "a competitor"}`, persona: "competitor" as Persona };
  return { scored: true, unscoredReason: null, persona };
}

export type NewPrompt = { text: string; topic?: string; persona?: Persona; intent?: Intent; source?: "user" | "suggested" | "research"; scope?: PromptScope; keyword?: string | null; demand?: number | null };

export async function addPrompts(projectId: string, items: NewPrompt[]) {
  const db = await getDb();
  const ctx = await loadProjectContext(projectId);
  const cap = await promptCap(projectId);
  const existing = await db
    .select({ id: s.prompts.id, status: s.prompts.status, text: s.promptVersions.text })
    .from(s.prompts)
    .innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId))
    .where(eq(s.prompts.projectId, projectId));
  const byText = new Map(existing.map((e) => [e.text.trim().toLowerCase(), e]));
  const results: { id: string; text: string; existing: boolean }[] = [];
  const fresh = items.filter((i) => {
    const t = i.text.trim();
    if (t.length < 3 || t.length > 500) throw new PromptError(`Prompts must be 3 to 500 characters: "${t.slice(0, 40)}"`);
    const hit = byText.get(t.toLowerCase());
    if (hit && hit.status !== "archived") {
      results.push({ id: hit.id, text: t, existing: true });
      return false;
    }
    return true;
  });
  if (fresh.length > cap.remaining) throw new PromptError(`Your plan tracks ${cap.cap} prompts and ${cap.occupied} are in use. Remove some or raise the plan's capacity.`, "cap");
  await db.transaction(async (tx) => {
    for (const i of fresh) {
      const text = i.text.trim();
      const hit = byText.get(text.toLowerCase());
      if (hit) {
        // Re-adding an archived prompt reuses it, keeping its history
        await tx.update(s.prompts).set({ status: "active" }).where(eq(s.prompts.id, hit.id));
        results.push({ id: hit.id, text, existing: false });
        continue;
      }
      const pid = id("prm");
      const vid = id("prv");
      const sc = scoring(text, i.persona ?? "discoverer", ctx);
      await tx.insert(s.prompts).values({ id: pid, projectId, topic: i.topic?.trim() || "General", persona: sc.persona, intent: i.intent ?? "awareness", scored: sc.scored, unscoredReason: sc.unscoredReason, currentVersionId: vid, source: i.source ?? "user", scope: i.scope ?? "niche", demandKeyword: i.keyword?.trim().toLowerCase() || null, ...(i.demand != null ? { demand: i.demand, demandSource: "dataforseo" as const, demandAt: new Date() } : {}) });
      await tx.insert(s.promptVersions).values({ id: vid, promptId: pid, version: 1, text });
      results.push({ id: pid, text, existing: false });
    }
  });
  return results;
}

// Rewording creates a new version; old answers stay tied to the old wording.
export async function editPrompt(projectId: string, promptId: string, text: string) {
  const db = await getDb();
  const ctx = await loadProjectContext(projectId);
  const [p] = await db.select().from(s.prompts).where(and(eq(s.prompts.id, promptId), eq(s.prompts.projectId, projectId)));
  if (!p) throw new PromptError("Prompt not found", "not_found");
  const t = text.trim();
  if (t.length < 3 || t.length > 500) throw new PromptError("Prompts must be 3 to 500 characters.");
  const [{ v }] = await db.select({ v: sql<number>`coalesce(max(${s.promptVersions.version}),0)::int` }).from(s.promptVersions).where(eq(s.promptVersions.promptId, promptId));
  const vid = id("prv");
  const sc = scoring(t, p.persona === "branded" || p.persona === "competitor" ? "discoverer" : p.persona, ctx);
  await db.insert(s.promptVersions).values({ id: vid, promptId, version: Number(v) + 1, text: t });
  await db.update(s.prompts).set({ currentVersionId: vid, scored: sc.scored, unscoredReason: sc.unscoredReason, persona: sc.scored ? p.persona : sc.persona }).where(eq(s.prompts.id, promptId));
  return { id: promptId, version: Number(v) + 1 };
}

export async function setPromptStatus(projectId: string, promptId: string, status: "active" | "paused" | "archived") {
  const db = await getDb();
  const r = await db.update(s.prompts).set({ status }).where(and(eq(s.prompts.id, promptId), eq(s.prompts.projectId, projectId))).returning({ id: s.prompts.id });
  if (!r.length) throw new PromptError("Prompt not found", "not_found");
}

// Niche or category. A category question needs a search term for demand.
export async function setPromptScope(projectId: string, promptId: string, scope: PromptScope, keyword?: string | null) {
  const db = await getDb();
  const set: Partial<typeof s.prompts.$inferInsert> = { scope };
  if (keyword !== undefined) Object.assign(set, { demandKeyword: keyword?.trim().toLowerCase() || null, demand: null, demandSource: null, demandAt: null });
  const r = await db.update(s.prompts).set(set).where(and(eq(s.prompts.id, promptId), eq(s.prompts.projectId, projectId))).returning({ id: s.prompts.id });
  if (!r.length) throw new PromptError("Prompt not found", "not_found");
}

export async function archiveTopic(projectId: string, topic: string) {
  const db = await getDb();
  const r = await db
    .update(s.prompts)
    .set({ status: "archived" })
    .where(and(eq(s.prompts.projectId, projectId), eq(s.prompts.topic, topic), ne(s.prompts.status, "archived")))
    .returning({ id: s.prompts.id });
  return r.length;
}

// Recompute scored/unscored after the brand or competitor list changes.
export async function rescorePrompts(projectId: string) {
  const db = await getDb();
  const ctx = await loadProjectContext(projectId);
  const rows = await db
    .select({ id: s.prompts.id, persona: s.prompts.persona, text: s.promptVersions.text })
    .from(s.prompts)
    .innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId))
    .where(eq(s.prompts.projectId, projectId));
  for (const r of rows) {
    const base = r.persona === "branded" || r.persona === "competitor" ? "discoverer" : r.persona;
    const sc = scoring(r.text, base, ctx);
    await db.update(s.prompts).set({ scored: sc.scored, unscoredReason: sc.unscoredReason, persona: sc.scored ? base : sc.persona }).where(eq(s.prompts.id, r.id));
  }
}
