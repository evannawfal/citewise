"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import type { Cadence, PlatformId, Stance } from "@/db/schema";
import { issueApiKey, requireProject } from "@/lib/auth";
import { createRun } from "@/lib/scans";
import { addPrompts, archiveTopic, editPrompt, setPromptScope, setPromptStatus } from "@/lib/services/prompts";
import { measureDemand, suggestCategoryPrompts } from "@/lib/services/category";
import { setCompetitor, updateBrand } from "@/lib/services/projects";
import { startResearch } from "@/lib/research";
import * as ex from "@/lib/actions/execute";
import { enqueue } from "@/lib/jobs/queue";
import { id, randomHex } from "@/lib/ids";
import { isPublicHttpsUrl, notify } from "@/lib/notify";
import * as github from "@/lib/github";
import { llmJson } from "@/lib/llm";
import { loadProjectContext } from "@/lib/data/context";
import { CADENCE_DAYS } from "@/lib/plans";
import { billingConfigured } from "@/lib/billing";
import { parsePlanInput } from "@/lib/plan-input";
import { rerank } from "@/lib/research";
import { REAL_PLATFORMS } from "@/lib/platforms";
import { cleanEngineModels } from "@/lib/engine-models";
import { done, guard, list, projectPath, str } from "@/lib/action-helpers";

// Server actions are callable with any arguments, so every id passed in is
// checked against the project the caller was authorized for (NF02).
async function ownAction(pid: string, actionId: string) {
  const db = await getDb();
  const [a] = await db.select({ id: s.actions.id }).from(s.actions).where(and(eq(s.actions.id, actionId), eq(s.actions.projectId, pid)));
  if (!a) throw new Error("No such action in this project.");
}

async function ownChange(pid: string, changeId: string) {
  const db = await getDb();
  const [c] = await db.select({ id: s.siteChanges.id }).from(s.siteChanges).where(and(eq(s.siteChanges.id, changeId), eq(s.siteChanges.projectId, pid)));
  if (!c) throw new Error("No such change in this project.");
}



// --- Scans -----------------------------------------------------------------
export async function runScan(pid: string) {
  return guard(pid, "/runs", () => createRun(pid, "manual"), (r) => `Scan started: ${r.expectedTotal} answers to collect.`);
}

// Lands on the Overview, where the first scan's progress is shown.
export async function runFirstScan(pid: string) {
  return guard(pid, "", () => createRun(pid, "manual"), (r) => `Scan started: ${r.expectedTotal} answers to collect.`);
}

// --- Prompts ---------------------------------------------------------------
export async function addPromptsAction(pid: string, fd: FormData) {
  const lines = str(fd, "text").split("\n").map((x) => x.trim()).filter(Boolean);
  return guard(
    pid,
    "/prompts",
    () => addPrompts(pid, lines.map((text) => ({ text, topic: str(fd, "topic") || "General", persona: (str(fd, "persona") || "discoverer") as never, intent: (str(fd, "intent") || "awareness") as never, scope: str(fd, "scope") === "category" ? ("category" as const) : ("niche" as const), keyword: str(fd, "keyword") || null }))),
    (r) => `${r.filter((x) => !x.existing).length} added${r.some((x) => x.existing) ? `, ${r.filter((x) => x.existing).length} already tracked` : ""}.`,
  );
}

export async function editPromptAction(pid: string, promptId: string, fd: FormData) {
  return guard(pid, "/prompts", () => editPrompt(pid, promptId, str(fd, "text")), "Prompt reworded. Earlier answers stay tied to the old wording.");
}

export async function setPromptStatusAction(pid: string, promptId: string, status: "active" | "paused" | "archived") {
  return guard(pid, "/prompts", () => setPromptStatus(pid, promptId, status), status === "archived" ? "Stopped tracking. History is kept." : status === "paused" ? "Paused." : "Resumed.");
}

export async function setPromptScopeAction(pid: string, promptId: string, fd: FormData) {
  const scope = str(fd, "scope") === "category" ? "category" : "niche";
  return guard(
    pid,
    "/prompts",
    async () => {
      await setPromptScope(pid, promptId, scope, fd.has("keyword") ? str(fd, "keyword") || null : undefined);
      if (scope === "category") await measureDemand(pid).catch((e) => console.warn("[demand]", (e as Error).message.replace(/[\r\n]/g, "")));
    },
    scope === "category" ? "Counted as a category question." : "Counted as a niche question.",
  );
}

// Broad questions written from the product category alone (no homepage)
export async function suggestCategoryAction(pid: string, sub = "/prompts") {
  return guard(pid, sub, () => suggestCategoryPrompts(pid), (n) => (n ? `${n} category questions suggested. Review them on the Prompts page.` : "No new category questions: the ones written were already tracked."));
}

export async function archiveTopicAction(pid: string, topic: string) {
  return guard(pid, "/prompts", () => archiveTopic(pid, topic), (n) => `Stopped tracking ${n} prompts in ${topic}.`);
}

const SuggestOut = z.object({
  prompts: z.array(z.object({ text: z.string(), topic: z.string(), persona: z.enum(["discoverer", "buyer", "evaluator"]), intent: z.enum(["comparison", "alternatives", "use_case", "purchase", "awareness"]), reason: z.string() })),
});

// Suggest new questions from weak topics and competitor comparisons (F10).
// Suggestions wait for approval before they join the tracked baseline.
export async function suggestPromptsAction(pid: string) {
  return guard(
    pid,
    "/prompts",
    async () => {
      const db = await getDb();
      const ctx = await loadProjectContext(pid);
      const existing = await db.select({ text: s.promptVersions.text, topic: s.prompts.topic }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(eq(s.prompts.projectId, pid));
      const out = await llmJson({
        name: "prompt_suggestions",
        system: "Suggest new buyer questions to track for AI-search visibility. Write them the way buyers type them, without naming the company or competitors. Avoid duplicates of existing questions. Prefer topics and buying situations the list does not cover yet.",
        user: `Company: ${ctx.brand.name} (${ctx.ownedDomain}). ${ctx.brand.positioning ?? ""}\nAudience: ${ctx.brand.audience ?? ""}\nCompetitors: ${ctx.tracked.map((c) => c.name).join(", ")}\nExisting questions:\n${existing.map((e) => `- [${e.topic}] ${e.text}`).join("\n")}\n\nSuggest 12.`,
        schema: SuggestOut,
        effort: "low",
        projectId: pid,
      });
      await db.insert(s.promptSuggestions).values(out.prompts.map((p) => ({ id: id("sug"), projectId: pid, ...p })));
      return out.prompts.length;
    },
    (n) => `${n} questions suggested. Review them below.`,
  );
}

export async function acceptSuggestionAction(pid: string, sid: string) {
  return guard(pid, "/prompts", async () => {
    const db = await getDb();
    const [sg] = await db.select().from(s.promptSuggestions).where(and(eq(s.promptSuggestions.id, sid), eq(s.promptSuggestions.projectId, pid)));
    if (!sg) throw new Error("Suggestion not found");
    await addPrompts(pid, [{ text: sg.text, topic: sg.topic, persona: sg.persona, intent: sg.intent, source: "suggested", scope: sg.scope, keyword: sg.keyword }]);
    await db.update(s.promptSuggestions).set({ status: "accepted" }).where(eq(s.promptSuggestions.id, sid));
    if (sg.scope === "category") await measureDemand(pid).catch((e) => console.warn("[demand]", (e as Error).message.replace(/[\r\n]/g, "")));
  });
}

export async function dismissSuggestionAction(pid: string, sid: string) {
  return guard(pid, "/prompts", async () => {
    const db = await getDb();
    await db.update(s.promptSuggestions).set({ status: "dismissed" }).where(and(eq(s.promptSuggestions.id, sid), eq(s.promptSuggestions.projectId, pid)));
  });
}

// --- Competitors and brand ------------------------------------------------
export async function competitorAction(pid: string, fd: FormData) {
  const status = str(fd, "status") as "tracked" | "excluded" | "suggested";
  const name = str(fd, "name");
  if (!name) done(pid, "/competitors", "Enter a company name.", "error");
  return guard(
    pid,
    "/competitors",
    () => setCompetitor(pid, { name, domain: fd.has("domain") ? str(fd, "domain") || null : undefined, aliases: fd.has("aliases") ? list(str(fd, "aliases")) : undefined, status }),
    status === "tracked" ? `Tracking ${name}. Stored answers were re-analyzed.` : status === "excluded" ? `${name} excluded.` : undefined,
  );
}

export async function updateBrandAction(pid: string, fd: FormData) {
  return guard(
    pid,
    "/settings",
    () =>
      updateBrand(pid, {
        name: str(fd, "name") || undefined,
        aliases: list(str(fd, "aliases")),
        products: list(str(fd, "products")),
        exclusions: list(str(fd, "exclusions")),
        notConfusedWith: list(str(fd, "notConfusedWith")).map((x) => {
          const [name, domain] = x.split("|").map((y) => y.trim());
          return { name, domain: domain || undefined, source: "user" as const };
        }),
        positioning: str(fd, "positioning") || null,
        audience: str(fd, "audience") || null,
        category: str(fd, "category") || null,
        tone: str(fd, "tone") || null,
        contentStyle: str(fd, "contentStyle") || null,
        excludedTopics: list(str(fd, "excludedTopics")),
      }),
    "Brand saved. Prompts were rescored and stored answers re-analyzed.",
  );
}

export async function saveFactsAction(pid: string, fd: FormData) {
  const facts = str(fd, "facts")
    .split("\n")
    .map((l) => l.split(":"))
    .filter((p) => p.length >= 2 && p[0].trim())
    .map(([label, ...rest]) => ({ label: label.trim(), value: rest.join(":").trim() }));
  return guard(pid, "/settings", () => updateBrand(pid, { facts }), "Brand facts saved.");
}

export async function projectSettingsAction(pid: string, fd: FormData) {
  return guard(
    pid,
    "/settings",
    async () => {
      const db = await getDb();
      const { project } = await requireProject(pid);
      const cadence = str(fd, "cadence") as Cadence;
      const known = new Set<string>(REAL_PLATFORMS.map((p) => p.id));
      const platforms = fd.getAll("platforms").map(String).filter((p) => known.has(p)) as PlatformId[];
      if (!platforms.length) throw new Error("Nothing was saved: tick at least one engine to scan.");
      const engineModels = cleanEngineModels(Object.fromEntries(REAL_PLATFORMS.map((p) => [p.id, str(fd, `model:${p.id}`)])));
      const repetitions = Math.min(3, Math.max(1, Number(str(fd, "repetitions") || 1)));
      const days = CADENCE_DAYS[cadence];
      await db
        .update(s.projects)
        .set({
          cadence,
          platforms,
          engineModels,
          repetitions,
          market: str(fd, "market") || project.market,
          focus: str(fd, "focus") || null,
          nextScanAt: days ? new Date((project.lastScanAt ?? new Date()).getTime() + days * 86_400_000) : null,
        })
        .where(eq(s.projects.id, pid));
    },
    "Settings saved. Changes apply from the next scan.",
  );
}

export async function correctMentionAction(pid: string, answerId: string, mentionId: string, fd: FormData) {
  return guard(pid, `/answers/${answerId}`, async () => {
    const db = await getDb();
    const v = str(fd, "stance") as Stance | "not_a_mention" | "reset";
    await db
      .update(s.mentions)
      .set(v === "reset" ? { reviewerStance: null, reviewedAt: null } : { reviewerStance: v, reviewedAt: new Date() })
      .where(and(eq(s.mentions.id, mentionId), eq(s.mentions.projectId, pid)));
  }, "Label corrected. Metrics use your correction.");
}

export async function accuracyAction(pid: string, flagId: string, status: "confirmed" | "dismissed" | "open") {
  return guard(pid, "/accuracy", async () => {
    const db = await getDb();
    await db.update(s.accuracyFlags).set({ status }).where(and(eq(s.accuracyFlags.id, flagId), eq(s.accuracyFlags.projectId, pid)));
  });
}

// --- Research and the plan -------------------------------------------------
export async function researchAgainAction(pid: string) {
  return guard(pid, "/plan", () => startResearch(pid, "manual"), "Research started. It takes a few minutes.");
}

export async function executeActionAction(pid: string, actionId: string, mode: "agent" | "one_shot") {
  const { session } = await requireProject(pid);
  return guard(pid, `/plan/${actionId}`, async () => (await ownAction(pid, actionId), ex.executeAction(actionId, { mode, actor: session.email })), "Started. Follow progress on this page.");
}

export async function transitionAction(pid: string, actionId: string, op: "start" | "dismiss" | "restore" | "sent" | "check", fd?: FormData) {
  const { session } = await requireProject(pid);
  return guard(pid, `/plan/${actionId}`, async () => {
    await ownAction(pid, actionId);
    if (op === "start") await ex.startAction(actionId, session.email);
    if (op === "dismiss") await ex.dismissAction(actionId, session.email, fd ? str(fd, "reason") : undefined);
    if (op === "restore") await ex.restoreAction(actionId, session.email);
    if (op === "sent") await ex.reportSent(actionId, session.email);
    if (op === "check") await enqueue("verify_action", { actionId }, { maxAttempts: 2 });
  });
}

export async function completeActionAction(pid: string, actionId: string, fd: FormData) {
  const { session } = await requireProject(pid);
  return guard(pid, `/plan/${actionId}`, async () => (await ownAction(pid, actionId), ex.completeAction(actionId, session.email, str(fd, "url") || null)), "Marked done. Checking the page now.");
}

export async function rankOverrideAction(pid: string, actionId: string, fd: FormData) {
  return guard(pid, `/plan/${actionId}`, async () => {
    await ownAction(pid, actionId);
    const v = str(fd, "rank");
    await ex.setRankOverride(actionId, v ? Math.max(1, Number(v)) : null);
    await rerank(pid);
  }, "Rank updated.");
}

export async function ownerAction(pid: string, actionId: string, fd: FormData) {
  return guard(pid, `/plan/${actionId}`, async () => {
    const db = await getDb();
    await db.update(s.actions).set({ owner: str(fd, "owner") || null }).where(and(eq(s.actions.id, actionId), eq(s.actions.projectId, pid)));
  });
}

export async function openPrAction(pid: string, actionId: string, changeId: string) {
  const { session } = await requireProject(pid);
  return guard(pid, `/plan/${actionId}`, async () => (await ownChange(pid, changeId), ex.openChangePullRequest(changeId, session.email)), (pr) => `Pull request opened: ${pr.url}`);
}

export async function discardChangeAction(pid: string, actionId: string, changeId: string) {
  return guard(pid, `/plan/${actionId}`, async () => (await ownChange(pid, changeId), ex.discardChange(changeId)), "Change discarded.");
}

// --- Content ---------------------------------------------------------------
// Revises the current revision by the instruction; the worker keeps
// everything the instruction does not mention.
export async function contentEditAction(pid: string, contentId: string, fd: FormData) {
  return guard(pid, `/content/${contentId}`, async () => {
    const instruction = str(fd, "instruction");
    if (!instruction) throw new Error("Say what to change.");
    await queueArticle(pid, contentId, instruction);
  }, "Revising in the background. Everything you did not mention stays as it is.");
}

// Writes a new draft from the plan item alone; edits on the current revision are not carried over.
export async function contentRegenerateAction(pid: string, contentId: string) {
  return guard(pid, `/content/${contentId}`, () => queueArticle(pid, contentId), "Writing a new draft in the background. The current revision stays in the list.");
}

async function queueArticle(pid: string, contentId: string, instruction?: string) {
  const db = await getDb();
  const [c] = await db.select({ id: s.content.id }).from(s.content).where(and(eq(s.content.id, contentId), eq(s.content.projectId, pid)));
  if (!c) throw new Error("Not found");
  await db.update(s.content).set({ state: "writing" }).where(eq(s.content.id, contentId));
  await enqueue("article", { contentId, mode: "one_shot", instruction }, { maxAttempts: 1 });
}

export async function saveRevisionAction(pid: string, contentId: string, fd: FormData) {
  return guard(pid, `/content/${contentId}`, async () => {
    const db = await getDb();
    const [c] = await db.select().from(s.content).where(and(eq(s.content.id, contentId), eq(s.content.projectId, pid)));
    if (!c) throw new Error("Not found");
    const [prev] = c.currentRevisionId ? await db.select().from(s.contentRevisions).where(eq(s.contentRevisions.id, c.currentRevisionId)) : [];
    const { storeRevision } = await import("@/lib/content/opportunities");
    const r = await storeRevision(contentId, { title: str(fd, "title") || c.title, metaDescription: str(fd, "description") || prev?.frontmatter.description || null, slug: c.slug, keywords: [], bodyMarkdown: str(fd, "body") }, "user", { plan: prev?.plan ?? null, sources: prev?.sources ?? [] });
    return r;
  }, (r) => (r.needsReview ? "Saved. The linter found something to fix before publishing." : "Saved as a new revision."));
}

// Going live is recorded only by markPublished (contentMarkPublished), which
// writes the publication record; this covers discarding and back to draft.
export async function contentStateAction(pid: string, contentId: string, state: "discarded" | "draft") {
  return guard(pid, `/content/${contentId}`, async () => {
    const db = await getDb();
    await db.update(s.content).set({ state, updatedAt: new Date() }).where(and(eq(s.content.id, contentId), eq(s.content.projectId, pid)));
  });
}


// --- Integrations ----------------------------------------------------------
export async function saveGithubAction(pid: string, fd: FormData) {
  return guard(
    pid,
    "/integrations",
    async () => {
      const db = await getDb();
      const [owner, repo] = str(fd, "repository").split("/");
      if (!owner || !repo) throw new Error("Repository must look like owner/name.");
      const token = str(fd, "token");
      const [existing] = await db.select().from(s.destinations).where(and(eq(s.destinations.projectId, pid), eq(s.destinations.platform, "github")));
      const values = {
        owner,
        repo,
        baseBranch: str(fd, "baseBranch") || "main",
        contentRoot: str(fd, "contentRoot") || "content/blog",
        publicRoutePattern: str(fd, "publicRoutePattern") || null,
        format: (str(fd, "format") || "md") as "md" | "mdx",
        ...(token ? { token } : {}),
      };
      const effectiveToken = token || existing?.token || process.env.GITHUB_TOKEN;
      let status: "connected" | "error" | "unchecked" = "unchecked";
      let statusMessage: string | null = "No token yet: add one here or set GITHUB_TOKEN on the server.";
      if (effectiveToken) {
        try {
          await github.checkRepo({ owner, repo, baseBranch: values.baseBranch, token: effectiveToken }, values.contentRoot);
          status = "connected";
          statusMessage = null;
        } catch (e) {
          status = "error";
          statusMessage = (e as Error).message.slice(0, 300);
        }
      }
      if (existing) await db.update(s.destinations).set({ ...values, status, statusMessage }).where(eq(s.destinations.id, existing.id));
      else await db.insert(s.destinations).values({ id: id("dst"), projectId: pid, platform: "github", ...values, status, statusMessage });
      return status;
    },
    (st) => (st === "connected" ? "GitHub connected." : "Saved. The connection check did not pass; see the message below."),
  );
}

export async function removeGithubAction(pid: string) {
  return guard(pid, "/integrations", async () => {
    const db = await getDb();
    await db.delete(s.destinations).where(and(eq(s.destinations.projectId, pid), eq(s.destinations.platform, "github")));
  }, "GitHub disconnected.");
}

export async function addWebhookAction(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  return guard(pid, "/integrations", async () => {
    const url = str(fd, "url");
    const kind = (str(fd, "kind") || "custom") as "custom" | "slack";
    if (!isPublicHttpsUrl(url)) throw new Error("Use a public https URL. Private, loopback and metadata addresses are refused.");
    const cats = fd.getAll("categories").map(String);
    const db = await getDb();
    await db.insert(s.webhooks).values({
      id: id("whk"),
      workspaceId: session.workspaceId,
      kind,
      name: str(fd, "name") || (kind === "slack" ? "Slack" : "Webhook"),
      url,
      signingSecret: `whsec_${randomHex(24)}`,
      categories: (cats.length ? cats : ["action_required", "error", "completion", "insight", "status_update"]) as never,
    });
  }, "Webhook added.");
}

export async function webhookAction(pid: string, webhookId: string, op: "delete" | "toggle" | "test") {
  const { session } = await requireProject(pid);
  return guard(pid, "/integrations", async () => {
    const db = await getDb();
    const where = and(eq(s.webhooks.id, webhookId), eq(s.webhooks.workspaceId, session.workspaceId));
    const [h] = await db.select().from(s.webhooks).where(where);
    if (!h) throw new Error("Webhook not found");
    if (op === "delete") await db.delete(s.webhooks).where(where);
    if (op === "toggle") await db.update(s.webhooks).set({ enabled: !h.enabled }).where(where);
    if (op === "test") await notify({ workspaceId: session.workspaceId, projectId: pid, category: h.categories[0] ?? "status_update", eventType: "geo.test", title: "Test notification", message: "Webhook delivery from Vayl is working.", href: projectPath(pid, "/integrations") });
  }, op === "test" ? "Test notification queued." : undefined);
}

export async function createApiKeyAction(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  const secret = await issueApiKey(session.workspaceId, session.userId, str(fd, "name") || "API key");
  revalidatePath(projectPath(pid, "/integrations"));
  // Shown once; never stored in plain form
  redirect(projectPath(pid, `/integrations?newKey=${encodeURIComponent(secret)}`));
}

export async function revokeApiKeyAction(pid: string, keyId: string) {
  const { session } = await requireProject(pid);
  return guard(pid, "/integrations", async () => {
    const db = await getDb();
    await db.update(s.apiKeys).set({ revokedAt: new Date() }).where(and(eq(s.apiKeys.id, keyId), eq(s.apiKeys.workspaceId, session.workspaceId)));
  }, "Key revoked.");
}

// With billing live a plan change must go through Checkout; this form only
// exists for servers without Stripe, where the plan sets limits and nothing
// is charged.
export async function planSettingsAction(pid: string, fd: FormData) {
  const { session } = await requireProject(pid);
  return guard(pid, "/settings", async () => {
    if (billingConfigured()) throw new Error("Change the plan on the Billing page.");
    if (session.role !== "owner") throw new Error("Only the workspace owner can change the plan.");
    const input = parsePlanInput({ promptCap: str(fd, "promptCap"), cadence: str(fd, "cadence"), credits: str(fd, "credits"), claude: fd.get("claude") === "on" });
    if (!input.ok) throw new Error(input.error);
    const db = await getDb();
    const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, session.workspaceId));
    await db
      .update(s.workspaces)
      .set({ plan: { ...w.plan, ...input.value } })
      .where(eq(s.workspaces.id, session.workspaceId));
  }, "Plan updated.");
}

export async function archiveProjectAction(pid: string) {
  await requireProject(pid);
  const db = await getDb();
  await db.update(s.projects).set({ archivedAt: new Date() }).where(eq(s.projects.id, pid));
  redirect("/");
}
