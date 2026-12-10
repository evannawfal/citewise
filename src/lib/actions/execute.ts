import { and, eq, inArray, max, min, sql, type SQL } from "drizzle-orm";
import { structuredPatch } from "diff";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import type { DiffHunk } from "@/db/schema";
import { id, slugify } from "@/lib/ids";
import { enqueue } from "@/lib/jobs/queue";
import { llmAvailable, llmJson, llmText, LlmUnavailableError } from "@/lib/llm";
import { loadProjectContext } from "@/lib/data/context";
import * as credits from "@/lib/credits";
import { CREDIT_COSTS } from "@/lib/plans";
import * as github from "@/lib/github";
import { fetchPage } from "@/lib/research/fetchpage";
import { auditSite } from "@/lib/research/technical";
import { notify } from "@/lib/notify";

export class ActionError extends Error {
  constructor(message: string, public code: "not_jam_work" | "needs_github" | "closed" | "already_drafted" | "no_model" | "invalid_state" = "invalid_state") {
    super(message);
  }
}

type Actor = string;

async function getAction(actionId: string) {
  const db = await getDb();
  const [a] = await db.select().from(s.actions).where(eq(s.actions.id, actionId));
  if (!a) throw new ActionError("Action not found");
  return a;
}

export async function logEvent(actionId: string, kind: string, actor: Actor, note?: string) {
  const db = await getDb();
  await db.insert(s.actionEvents).values({ id: id("aev"), actionId, kind, actor, note: note ?? null });
}

async function setStatus(actionId: string, status: (typeof s.actions.$inferSelect)["status"], extra: Partial<typeof s.actions.$inferInsert> = {}) {
  const db = await getDb();
  await db.update(s.actions).set({ status, updatedAt: new Date(), ...extra }).where(eq(s.actions.id, actionId));
}

export async function githubDestination(projectId: string) {
  const db = await getDb();
  const [d] = await db.select().from(s.destinations).where(and(eq(s.destinations.projectId, projectId), eq(s.destinations.platform, "github")));
  const token = d?.token || process.env.GITHUB_TOKEN;
  if (!d || !d.owner || !d.repo || !token) return null;
  return { row: d, dest: { owner: d.owner, repo: d.repo, baseBranch: d.baseBranch ?? "main", token } };
}

export function executability(a: typeof s.actions.$inferSelect, hasGithub: boolean): { ok: boolean; reason: string | null } {
  if (["done", "verified", "dismissed", "superseded"].includes(a.status)) return { ok: false, reason: "closed" };
  if (!llmAvailable()) return { ok: false, reason: "no_model" };
  if (a.kind === "page_edit" || a.kind === "technical") return { ok: true, reason: hasGithub ? null : "no_repo_spec_only" };
  return { ok: true, reason: null };
}

// "Have Citewise do it" (F31-F34). Work runs in the background; nothing is
// published or merged without a person.
export async function executeAction(actionId: string, opts: { mode: "agent" | "one_shot"; actor: Actor; auto?: boolean }) {
  const db = await getDb();
  const a = await getAction(actionId);
  if (["done", "verified", "dismissed", "superseded"].includes(a.status)) throw new ActionError("This action is closed.", "closed");
  if (!llmAvailable()) throw new ActionError(new LlmUnavailableError().message, "no_model");
  const ctx = await loadProjectContext(a.projectId);

  if (a.kind === "new_page") {
    const existing = await db.select().from(s.content).where(and(eq(s.content.actionId, a.id), inArray(s.content.state, ["writing", "draft", "published"])));
    if (existing.length) throw new ActionError("A draft already exists for this action.", "already_drafted");
    if (a.claimKind === "agent" && a.claimExpiresAt && a.claimExpiresAt > new Date()) throw new ActionError("An agent is writing this page right now.", "invalid_state");
    await credits.ensure(ctx.project.workspaceId, opts.mode === "agent" ? CREDIT_COSTS.article_agent : CREDIT_COSTS.article_quick);
    const cid = id("cnt");
    await db.insert(s.content).values({ id: cid, projectId: a.projectId, actionId: a.id, title: a.title, slug: slugify(a.title), state: "writing" });
    await db.update(s.actions).set({ claimKind: "pipeline", claimedBy: "citewise", claimExpiresAt: new Date(Date.now() + 30 * 60_000), creationFailure: null }).where(eq(s.actions.id, a.id));
    await enqueue("article", { contentId: cid, mode: opts.mode }, { maxAttempts: 2 });
    await setStatus(a.id, "in_progress", { owner: a.owner ?? "Citewise" });
    await logEvent(a.id, "execution_started", opts.actor, opts.auto ? "Drafted automatically after the first research run" : `Drafting (${opts.mode === "agent" ? "researched" : "quick draft"})`);
    return { kind: "content" as const, contentId: cid };
  }
  if (a.kind === "page_edit" || a.kind === "technical") {
    const open = await db.select().from(s.siteChanges).where(and(eq(s.siteChanges.actionId, a.id), inArray(s.siteChanges.status, ["preparing", "proposed", "opening", "in_review"])));
    if (open.length) return { kind: "change" as const, changeId: open[0].id };
    const chId = id("chg");
    await db.insert(s.siteChanges).values({ id: chId, projectId: a.projectId, actionId: a.id, status: "preparing" });
    await enqueue("execute_action", { op: "prepare_change", changeId: chId }, { maxAttempts: 2 });
    await setStatus(a.id, "in_progress", { owner: a.owner ?? "Citewise" });
    await logEvent(a.id, "execution_started", opts.actor, "Preparing the code change");
    return { kind: "change" as const, changeId: chId };
  }
  // Outreach and community: a draft for a person to send
  await credits.ensure(ctx.project.workspaceId, CREDIT_COSTS.pitch_draft);
  await enqueue("execute_action", { op: "draft_pitch", actionId: a.id }, { maxAttempts: 2 });
  await setStatus(a.id, "in_progress");
  await logEvent(a.id, "execution_started", opts.actor, a.kind === "community" ? "Drafting a reply" : "Drafting a pitch");
  return { kind: "draft" as const };
}

export async function draftPitch(actionId: string) {
  const db = await getDb();
  const a = await getAction(actionId);
  const ctx = await loadProjectContext(a.projectId);
  let pageNote = "";
  if (a.targetUrl) {
    try {
      const p = await fetchPage(a.targetUrl);
      if (!("blocked" in p)) pageNote = `Page title: ${p.title}\nHeadings: ${p.headings.slice(0, 20).join(" | ")}\nExcerpt: ${p.text.slice(0, 2500)}`;
    } catch {
      /* draft without the page */
    }
  }
  const draft = await llmText({
    system:
      a.kind === "community"
        ? "Write a reply to a community thread from someone who works at the company. Be genuinely helpful first, mention the product only where it answers the question, and disclose the affiliation in one plain sentence. No marketing language."
        : "Write a short outreach email to the editor of a list or review page, asking to be considered for inclusion. Lead with why their readers would care, give two specific, checkable facts, and keep it under 150 words. Include a subject line.",
    user: [
      `Company: ${ctx.brand.name} (${ctx.ownedDomain}). ${ctx.brand.positioning ?? ""}`,
      `Facts:\n${ctx.brand.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "(none)"}`,
      `Target: ${a.targetUrl}`,
      `Why: ${a.why}`,
      pageNote,
    ].join("\n\n"),
    tier: "smart",
    effort: "low",
    purpose: a.kind === "community" ? "community_reply" : "outreach_pitch",
    projectId: a.projectId,
  });
  await db.update(s.actions).set({ draft, updatedAt: new Date() }).where(eq(s.actions.id, a.id));
  await credits.charge(ctx.project.workspaceId, CREDIT_COSTS.pitch_draft, a.kind === "community" ? "Community reply draft" : "Outreach pitch draft", a.id);
  await logEvent(a.id, "drafted", "jam", "Draft ready to copy");
}

// ---------------------------------------------------------------------------
// Code changes for page_edit and technical actions
// ---------------------------------------------------------------------------
const FilePick = z.object({ path: z.string().nullable(), createsFile: z.boolean(), reason: z.string() });
const Edited = z.object({ content: z.string(), summary: z.string() });

export async function prepareChange(changeId: string) {
  const db = await getDb();
  const [ch] = await db.select().from(s.siteChanges).where(eq(s.siteChanges.id, changeId));
  if (!ch || ch.status !== "preparing" || !ch.actionId) return;
  const a = await getAction(ch.actionId);
  const ctx = await loadProjectContext(a.projectId);
  const gh = await githubDestination(a.projectId);
  const brief = `Change: ${a.title}\nWhy: ${a.why}\n${a.details.map((d) => `- ${d}`).join("\n")}\nTarget page: ${a.targetUrl ?? "(site-wide)"}\nFacts:\n${ctx.brand.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n")}`;
  try {
    if (!gh) {
      // No repository: produce a developer change specification instead (F33)
      const spec = await llmText({
        system: "Write a precise developer change specification in Markdown: the file or page to change, the exact new copy or code, and how to check it worked. No preamble.",
        user: `${ctx.brand.name} (${ctx.ownedDomain})\n${brief}`,
        effort: "low",
        purpose: "change_spec",
        projectId: a.projectId,
      });
      await db.update(s.siteChanges).set({ status: "proposed", summary: "Change specification (no repository connected)", newContent: spec, filePath: null, updatedAt: new Date() }).where(eq(s.siteChanges.id, ch.id));
      await logEvent(a.id, "change_prepared", "jam", "Change specification ready; connect GitHub to get a pull request");
      return;
    }
    const tree = await github.listTree(gh.dest);
    const candidates = tree.filter((p) => !/node_modules|\.lock$|^\.git|\.(png|jpe?g|gif|svg|webp|ico|woff2?)$/i.test(p)).slice(0, 4000);
    const pick = await llmJson({
      name: "file_pick",
      tier: "fast",
      system: "Pick the single repository file that should change for this website edit, or say a new file is needed (give its path). Prefer content and page files over components when copy changes.",
      user: `${brief}\n\nRepository files:\n${candidates.join("\n")}`,
      schema: FilePick,
      projectId: a.projectId,
    });
    if (!pick.path) throw new Error(`Could not find a file to change: ${pick.reason}`);
    const before = pick.createsFile ? "" : ((await github.readFile(gh.dest, pick.path)) ?? "");
    const edited = await llmJson({
      name: "file_edit",
      system: "Return the complete new contents of the file with the requested change made. Change only what the request needs; keep formatting, imports and style. Never invent facts.",
      user: `${brief}\n\nFile: ${pick.path}\n\`\`\`\n${before.slice(0, 60000)}\n\`\`\``,
      schema: Edited,
      maxOutputTokens: 32000,
      effort: "low",
      projectId: a.projectId,
    });
    const patch = structuredPatch(pick.path, pick.path, before, edited.content, "", "", { context: 3 });
    const hunks: DiffHunk[] = patch.hunks.map((h) => ({
      oldStart: h.oldStart,
      oldLines: h.oldLines,
      newStart: h.newStart,
      newLines: h.newLines,
      lines: h.lines.map((l) => ({ kind: l.startsWith("+") ? "add" : l.startsWith("-") ? "remove" : "context", text: l.slice(1) })),
    }));
    if (!hunks.length) throw new Error("The model returned the file unchanged.");
    await db
      .update(s.siteChanges)
      .set({ status: "proposed", repository: `${gh.dest.owner}/${gh.dest.repo}`, baseBranch: gh.dest.baseBranch, filePath: pick.path, createsFile: pick.createsFile, summary: edited.summary, hunks, newContent: edited.content, updatedAt: new Date() })
      .where(eq(s.siteChanges.id, ch.id));
    await logEvent(a.id, "change_prepared", "jam", `${pick.path}: ${edited.summary}`);
    await notify({ workspaceId: ctx.project.workspaceId, projectId: ctx.project.id, category: "action_required", eventType: "geo.change.proposed", title: "A code change is ready to review", message: a.title, href: `/p/${ctx.project.id}/plan/${a.id}` });
  } catch (e) {
    await db.update(s.siteChanges).set({ status: "failed", failureMessage: (e as Error).message.slice(0, 600), updatedAt: new Date() }).where(eq(s.siteChanges.id, ch.id));
    await logEvent(a.id, "change_failed", "jam", (e as Error).message.slice(0, 300));
  }
}

export async function openChangePullRequest(changeId: string, actor: Actor) {
  const db = await getDb();
  const [ch] = await db.select().from(s.siteChanges).where(eq(s.siteChanges.id, changeId));
  if (!ch || ch.status !== "proposed") throw new ActionError("This change is not ready for a pull request.");
  if (!ch.filePath || ch.newContent == null) throw new ActionError("Connect a GitHub repository to open pull requests.", "needs_github");
  const gh = await githubDestination(ch.projectId);
  if (!gh) throw new ActionError("Connect a GitHub repository to open pull requests.", "needs_github");
  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, ch.projectId));
  await credits.ensure(project.workspaceId, CREDIT_COSTS.make_pr);
  const a = ch.actionId ? await getAction(ch.actionId) : null;
  // Claim the change so a double click cannot open two pull requests
  const claimed = await db
    .update(s.siteChanges)
    .set({ status: "opening" })
    .where(and(eq(s.siteChanges.id, ch.id), eq(s.siteChanges.status, "proposed")))
    .returning({ id: s.siteChanges.id });
  if (!claimed.length) throw new ActionError("This change is not ready for a pull request.");
  try {
    const branch = `citewise/${slugify(a?.title ?? "change").slice(0, 40)}-${ch.id.slice(-6)}`;
    const pr = await github.openPullRequest(gh.dest, {
      branch,
      files: [{ path: ch.filePath, content: ch.newContent }],
      title: a?.title ?? ch.summary ?? "Citewise change",
      body: `${ch.summary ?? ""}\n\n**Why:** ${a?.why ?? ""}\n\nPrepared by Citewise. Review before merging; nothing ships on its own.`,
    });
    await db.update(s.siteChanges).set({ status: "in_review", branch, prUrl: pr.url, prNumber: pr.number, updatedAt: new Date() }).where(eq(s.siteChanges.id, ch.id));
    await credits.charge(project.workspaceId, CREDIT_COSTS.make_pr, "Make PR", ch.id);
    if (a) await logEvent(a.id, "pr_opened", actor, pr.url);
    await notify({ workspaceId: project.workspaceId, projectId: project.id, category: "status_update", eventType: "geo.pr.opened", title: "Pull request opened", message: a?.title ?? pr.url, href: `/p/${project.id}/plan/${a?.id ?? ""}` });
    return pr;
  } catch (e) {
    await db.update(s.siteChanges).set({ status: "proposed", failureMessage: (e as Error).message.slice(0, 600) }).where(eq(s.siteChanges.id, ch.id));
    throw e;
  }
}

export async function discardChange(changeId: string) {
  const db = await getDb();
  const [ch] = await db.select().from(s.siteChanges).where(eq(s.siteChanges.id, changeId));
  if (!ch || !["proposed", "failed", "preparing"].includes(ch.status)) throw new ActionError("Only a change that has no pull request can be discarded.");
  await db.update(s.siteChanges).set({ status: "discarded", updatedAt: new Date() }).where(eq(s.siteChanges.id, ch.id));
}

// ---------------------------------------------------------------------------
// Status transitions (idempotent). done triggers one verification check.
// ---------------------------------------------------------------------------
export async function startAction(actionId: string, actor: Actor) {
  const a = await getAction(actionId);
  if (a.status === "in_progress") return a;
  if (a.status !== "suggested") throw new ActionError(`Cannot start an action that is ${a.status}.`);
  await setStatus(a.id, "in_progress", { owner: actor });
  await logEvent(a.id, "started", actor);
}

// verifyDelayMs: how long to wait before checking the live page. A merge
// needs time to deploy before the change can be seen.
export async function completeAction(actionId: string, actor: Actor, url?: string | null, verifyDelayMs = 1000) {
  const a = await getAction(actionId);
  if (a.status === "done" || a.status === "verified") return;
  if (a.status === "dismissed" || a.status === "superseded") throw new ActionError(`Cannot complete an action that is ${a.status}.`);
  await setStatus(a.id, "done", { doneUrl: url ?? a.doneUrl ?? a.targetUrl, doneAt: new Date() });
  await logEvent(a.id, "done", actor, url ?? undefined);
  await enqueue("verify_action", { actionId: a.id }, { delayMs: verifyDelayMs, maxAttempts: 2 });
}

export async function dismissAction(actionId: string, actor: Actor, reason?: string) {
  const a = await getAction(actionId);
  if (a.status === "dismissed") return;
  await setStatus(a.id, "dismissed");
  await logEvent(a.id, "dismissed", actor, reason);
}

export async function restoreAction(actionId: string, actor: Actor) {
  const a = await getAction(actionId);
  if (a.status !== "dismissed") return;
  await setStatus(a.id, "suggested");
  await logEvent(a.id, "restored", actor);
}

export async function reportSent(actionId: string, actor: Actor) {
  const a = await getAction(actionId);
  if (a.kind !== "outreach") throw new ActionError("Only outreach actions can be marked sent.");
  if (a.status === "sent") return;
  await setStatus(a.id, "sent");
  await logEvent(a.id, "sent", actor, "Pitch sent; watching the page for the brand");
}

export async function setRankOverride(actionId: string, rank: number | null) {
  const db = await getDb();
  await db.update(s.actions).set({ rankOverride: rank, updatedAt: new Date() }).where(eq(s.actions.id, actionId));
}

// Check the finished work once: the page is live and says what it should.
export async function verifyAction(actionId: string) {
  const a = await getAction(actionId);
  const sent = a.status === "sent" && a.kind === "outreach";
  if (a.status !== "done" && a.status !== "unverified" && !sent) return;
  const ctx = await loadProjectContext(a.projectId);
  const url = a.doneUrl ?? a.targetUrl;
  let ok = false;
  let note = "";
  try {
    if (ctx.project.isDemo) {
      ok = true;
      note = "Sample workspace: verification is simulated.";
    } else if (a.kind === "technical") {
      const audit = await auditSite(ctx.ownedDomain);
      const checkId = a.fingerprint.replace(/^tech:/, "");
      const c = audit.checks.find((x) => x.id === checkId);
      ok = c?.status === "fine";
      note = c ? `${c.label}: ${c.detail}` : "Check not found in the latest audit";
    } else if (a.kind === "outreach" || a.kind === "community") {
      if (!url) throw new Error("No URL to check");
      const p = await fetchPage(url);
      if ("blocked" in p) throw new Error(p.reason);
      const names = [ctx.brand.name, ...ctx.brand.aliases].map((x) => x.toLowerCase());
      ok = names.some((n) => p.text.toLowerCase().includes(n));
      note = ok ? `${ctx.brand.name} now appears on ${url}` : `${ctx.brand.name} does not appear on ${url} yet`;
    } else {
      if (!url) throw new Error("No URL to check");
      if (isGitHubPullUrl(url)) {
        note = "Reported with a pull request link; the page will be checked once it is live at the target URL.";
        ok = false;
      } else {
        const p = await fetchPage(url);
        if ("blocked" in p) throw new Error(p.reason);
        ok = p.status < 400 && p.wordCount > 100;
        note = ok ? `Live: HTTP ${p.status}, ${p.wordCount.toLocaleString()} words, title "${p.title ?? ""}"` : `HTTP ${p.status}, ${p.wordCount} words`;
      }
    }
  } catch (e) {
    note = `Could not check: ${(e as Error).message}`;
  }
  if (sent && !ok) {
    // A pitch that has not landed yet is not a failure; keep waiting.
    await setStatus(a.id, "sent", { checkNote: note });
    await logEvent(a.id, "rechecked", "jam", note);
    return;
  }
  // Measurement starts from the moment the brand was first seen on the page
  await setStatus(a.id, ok ? "verified" : "unverified", { checkNote: note, ...(sent ? { doneAt: new Date(), doneUrl: url } : {}) });
  await logEvent(a.id, ok ? "verified" : "unverified", "jam", note);
}

const DAY = 86_400_000;

// Sent pitches are checked again every few days until the page names the brand
// or the pitch is old enough to give up on. Finished work that could not be
// confirmed is checked daily for a week, since a deploy or a cache can lag
// behind the first look.
export async function queueSentRechecks() {
  await queueRechecks(and(eq(s.actions.status, "sent"), eq(s.actions.kind, "outreach"))!, ["sent", "rechecked"], 3 * DAY, 90 * DAY);
  await queueRechecks(eq(s.actions.status, "unverified"), ["done", "unverified"], DAY, 7 * DAY);
}

async function queueRechecks(which: SQL, eventKinds: string[], every: number, until: number) {
  const db = await getDb();
  const sent = await db.select({ id: s.actions.id }).from(s.actions).where(which);
  if (!sent.length) return;
  const ids = sent.map((x) => x.id);
  const last = await db
    .select({ actionId: s.actionEvents.actionId, first: min(s.actionEvents.createdAt), last: max(s.actionEvents.createdAt) })
    .from(s.actionEvents)
    .where(and(inArray(s.actionEvents.actionId, ids), inArray(s.actionEvents.kind, eventKinds)))
    .groupBy(s.actionEvents.actionId);
  const pending = await db
    .select({ actionId: sql<string>`${s.jobs.payload}->>'actionId'` })
    .from(s.jobs)
    .where(and(eq(s.jobs.queue, "verify_action"), inArray(s.jobs.status, ["queued", "running"])));
  const busy = new Set(pending.map((p) => p.actionId));
  const now = Date.now();
  for (const r of last) {
    if (!r.first || !r.last || busy.has(r.actionId)) continue;
    if (now - r.last.getTime() < every || now - r.first.getTime() > until) continue;
    await enqueue("verify_action", { actionId: r.actionId }, { maxAttempts: 2 });
  }
}

function isGitHubPullUrl(url: string) {
  try {
    const u = new URL(url);
    return ["github.com", "www.github.com"].includes(u.hostname.toLowerCase()) && /^\/[^/]+\/[^/]+\/pull\//.test(u.pathname);
  } catch {
    return false;
  }
}
