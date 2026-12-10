import { and, asc, desc, eq, inArray, isNull, lte, ne } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { enqueue } from "@/lib/jobs/queue";
import * as credits from "@/lib/credits";
import { CREDIT_COSTS } from "@/lib/plans";
import * as github from "@/lib/github";
import { renderMarkdown } from "@/lib/markdown";
import { renderMarkdownFile } from "./article";
import { notify } from "@/lib/notify";

// Where finished pages go. A delivery is one attempt to ship one revision to
// one destination, now or at a set time. GitHub deliveries are pull
// requests: they stay "in review" until someone merges, and only then does
// the page count as live. Webflow items are created as drafts.

export class DeliveryError extends Error {}

export type Dest = typeof s.destinations.$inferSelect;

export async function listDestinations(projectId: string) {
  const db = await getDb();
  return db.select().from(s.destinations).where(eq(s.destinations.projectId, projectId)).orderBy(asc(s.destinations.createdAt));
}

export function destinationView(d: Dest) {
  return {
    id: d.id,
    projectId: d.projectId,
    platform: d.platform,
    displayName: d.displayName ?? (d.platform === "github" && d.owner ? `${d.owner}/${d.repo}` : d.platform),
    autoPublish: d.autoPublish,
    cadence: d.publishCadence,
    connection: { status: d.status === "connected" ? "ok" : d.status === "error" ? "problem" : "unchecked", message: d.statusMessage },
    createdAt: d.createdAt,
  };
}

export async function createDestination(projectId: string, platform: "github" | "webflow" | "markdown") {
  const db = await getDb();
  if (platform === "github") {
    const [ex] = await db.select().from(s.destinations).where(and(eq(s.destinations.projectId, projectId), eq(s.destinations.platform, "github")));
    if (ex) return ex.id;
  }
  const did = id("dst");
  await db.insert(s.destinations).values({ id: did, projectId, platform });
  return did;
}

export async function configureWebflow(projectId: string, destinationId: string, cfg: { token?: string; collectionId: string; bodyField?: string; summaryField?: string; publicRoutePattern?: string }) {
  const db = await getDb();
  const [d] = await db.select().from(s.destinations).where(and(eq(s.destinations.id, destinationId), eq(s.destinations.projectId, projectId)));
  if (!d || d.platform !== "webflow") throw new DeliveryError("No such Webflow destination");
  const token = cfg.token || d.token;
  if (!token) throw new DeliveryError("A Webflow API token with CMS write access is required.");
  let status: "connected" | "error" = "connected";
  let message: string | null = null;
  let name = d.displayName;
  try {
    const res = await fetch(`https://api.webflow.com/v2/collections/${cfg.collectionId}`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Webflow answered ${res.status}`);
    const j = (await res.json()) as { displayName?: string; fields?: { slug: string; type: string }[] };
    name = `Webflow: ${j.displayName ?? cfg.collectionId}`;
    const rich = j.fields?.find((f) => f.type === "RichText")?.slug;
    cfg.bodyField ??= rich ?? "post-body";
  } catch (e) {
    status = "error";
    message = (e as Error).message;
  }
  await db
    .update(s.destinations)
    .set({ token, displayName: name, publicRoutePattern: cfg.publicRoutePattern ?? d.publicRoutePattern, config: { collectionId: cfg.collectionId, bodyField: cfg.bodyField ?? "post-body", summaryField: cfg.summaryField ?? "post-summary" }, status, statusMessage: message })
    .where(eq(s.destinations.id, d.id));
}

// Turning on automatic publishing for one destination turns it off for the
// project's others, so one page never ships twice.
export async function setPolicy(projectId: string, destinationId: string, p: { autoPublish: boolean; cadence?: "daily" | "weekly" | null }) {
  const db = await getDb();
  if (p.autoPublish) await db.update(s.destinations).set({ autoPublish: false, nextAutoPublishAt: null }).where(and(eq(s.destinations.projectId, projectId), ne(s.destinations.id, destinationId)));
  const cadence = p.autoPublish ? (p.cadence ?? "weekly") : null;
  await db
    .update(s.destinations)
    .set({ autoPublish: p.autoPublish, publishCadence: cadence, nextAutoPublishAt: p.autoPublish ? new Date(Date.now() + 60_000) : null })
    .where(and(eq(s.destinations.id, destinationId), eq(s.destinations.projectId, projectId)));
}

export async function removeDestination(projectId: string, destinationId: string) {
  const db = await getDb();
  await db.delete(s.destinations).where(and(eq(s.destinations.id, destinationId), eq(s.destinations.projectId, projectId)));
}

export async function publish(projectId: string, contentId: string, destinationId: string, when: { now: true } | { at: Date }, automatic = false) {
  const db = await getDb();
  const [c] = await db.select().from(s.content).where(and(eq(s.content.id, contentId), eq(s.content.projectId, projectId)));
  if (!c?.currentRevisionId) throw new DeliveryError("This content has no draft yet.");
  const [d] = await db.select().from(s.destinations).where(and(eq(s.destinations.id, destinationId), eq(s.destinations.projectId, projectId)));
  if (!d) throw new DeliveryError("No such destination");
  if (d.platform === "markdown") throw new DeliveryError("Markdown is a download; there is nothing to publish to.");
  const [active] = await db.select().from(s.deliveries).where(and(eq(s.deliveries.contentId, contentId), eq(s.deliveries.destinationId, destinationId), inArray(s.deliveries.state, ["scheduled", "in_review"])));
  if (active) throw new DeliveryError(active.state === "in_review" ? "A pull request is already open for this page." : "This page is already scheduled for this destination.");
  const [rev] = await db.select({ body: s.contentRevisions.bodyMarkdown }).from(s.contentRevisions).where(eq(s.contentRevisions.id, c.currentRevisionId));
  const unchecked = rev?.body.match(/\[VERIFY:[^\]]*\]/g)?.length ?? 0;
  if (unchecked) throw new DeliveryError(`${unchecked} claim${unchecked === 1 ? "" : "s"} in this draft ${unchecked === 1 ? "is" : "are"} still marked [VERIFY]. Check each one and remove the marker before publishing.`);
  const at = "now" in when ? new Date() : when.at;
  const did = id("dlv");
  await db.insert(s.deliveries).values({ id: did, contentId, destinationId, automatic, state: "scheduled", deliverAt: at });
  await enqueue("delivery", { op: "run", deliveryId: did }, { delayMs: Math.max(0, at.getTime() - Date.now()), maxAttempts: 2 });
  return did;
}

export async function cancel(projectId: string, contentId: string, destinationId: string, withdraw = false) {
  const db = await getDb();
  const [dl] = await db
    .select({ dl: s.deliveries, d: s.destinations })
    .from(s.deliveries)
    .innerJoin(s.destinations, eq(s.destinations.id, s.deliveries.destinationId))
    .where(and(eq(s.deliveries.contentId, contentId), eq(s.deliveries.destinationId, destinationId), inArray(s.deliveries.state, ["scheduled", "in_review"]), eq(s.destinations.projectId, projectId)));
  if (!dl) return { cancelled: false };
  if (dl.dl.state === "in_review") {
    if (!withdraw) throw new DeliveryError("A pull request is open. Send withdraw=true to close it.");
    if (dl.d.platform === "github" && dl.dl.prNumber) {
      const token = dl.d.token || process.env.GITHUB_TOKEN;
      if (token && dl.d.owner && dl.d.repo) await github.closePullRequest({ owner: dl.d.owner, repo: dl.d.repo, baseBranch: dl.d.baseBranch ?? "main", token }, dl.dl.prNumber);
    }
  }
  await db.update(s.deliveries).set({ state: "cancelled", cancelledAt: new Date() }).where(eq(s.deliveries.id, dl.dl.id));
  return { cancelled: true };
}

export async function runDelivery(deliveryId: string) {
  const db = await getDb();
  const [dl] = await db.select().from(s.deliveries).where(eq(s.deliveries.id, deliveryId));
  if (!dl || dl.state !== "scheduled") return;
  if (dl.deliverAt.getTime() > Date.now() + 60_000) return;
  const [d] = await db.select().from(s.destinations).where(eq(s.destinations.id, dl.destinationId));
  const [c] = await db.select().from(s.content).where(eq(s.content.id, dl.contentId));
  const [rev] = await db.select().from(s.contentRevisions).where(eq(s.contentRevisions.id, c.currentRevisionId!));
  const [p] = await db.select().from(s.projects).where(eq(s.projects.id, c.projectId));
  await db.update(s.deliveries).set({ attemptedAt: new Date() }).where(eq(s.deliveries.id, dl.id));
  try {
    if (d.platform === "github") {
      const token = d.token || process.env.GITHUB_TOKEN;
      if (!token || !d.owner || !d.repo) throw new DeliveryError("The GitHub destination is not configured.");
      await credits.ensure(p.workspaceId, CREDIT_COSTS.make_pr);
      const dest = { owner: d.owner, repo: d.repo, baseBranch: d.baseBranch ?? "main", token };
      const root = (d.contentRoot ?? "content/blog").replace(/^\/|\/$/g, "");
      const fm = { ...rev.frontmatter, ...(rev.jsonLd.length ? { jsonLd: JSON.stringify(rev.jsonLd) } : {}) };
      const pr = await github.openPullRequest(dest, {
        branch: `citewise/${c.slug.slice(0, 50)}-${dl.id.slice(-6)}`,
        files: [{ path: `${root}/${c.slug}.${d.format ?? "md"}`, content: renderMarkdownFile({ frontmatter: fm, bodyMarkdown: rev.bodyMarkdown }, c.title) }],
        title: `New page: ${c.title}`,
        body: [
          "Drafted by Citewise from AI-answer evidence. Nothing goes live until this is merged.",
          rev.findings.length ? `\nLinter findings:\n${rev.findings.map((f) => `- ${f.severity === "blocking" ? "**Fix:**" : "Note:"} ${f.message}`).join("\n")}` : "",
          `\nClaims to verify before merging:\n${(rev.plan?.claimsToCheck ?? []).map((x) => `- [ ] ${x}`).join("\n") || "- none listed"}`,
          rev.jsonLd.length ? "\nStructured data (Article, Organization, WebSite, FAQPage where it fits) is in the jsonLd front matter field." : "",
        ].join("\n"),
      });
      await db.update(s.deliveries).set({ state: "in_review", prUrl: pr.url, prNumber: pr.number }).where(eq(s.deliveries.id, dl.id));
      await db.update(s.content).set({ prUrl: pr.url, updatedAt: new Date() }).where(eq(s.content.id, c.id));
      await credits.charge(p.workspaceId, CREDIT_COSTS.make_pr, "Make PR (article)", c.id, "make_pr");
      await notify({ workspaceId: p.workspaceId, projectId: p.id, category: "action_required", eventType: "geo.pr.opened", title: "Pull request ready for review", message: c.title, href: `/p/${p.id}/content/${c.id}`, data: { contentId: c.id, deliveryId: dl.id } });
    } else if (d.platform === "webflow") {
      const res = await fetch(`https://api.webflow.com/v2/collections/${d.config.collectionId}/items`, {
        method: "POST",
        headers: { authorization: `Bearer ${d.token}`, "content-type": "application/json" },
        body: JSON.stringify({ isArchived: false, isDraft: true, fieldData: { name: c.title, slug: c.slug, [d.config.bodyField ?? "post-body"]: renderMarkdown(rev.bodyMarkdown), [d.config.summaryField ?? "post-summary"]: rev.frontmatter.description ?? "" } }),
      });
      if (!res.ok) throw new DeliveryError(`Webflow answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const item = (await res.json()) as { id: string };
      await db.update(s.deliveries).set({ state: "in_review", itemUrl: `https://webflow.com/dashboard (CMS item ${item.id})` }).where(eq(s.deliveries.id, dl.id));
      await notify({ workspaceId: p.workspaceId, projectId: p.id, category: "action_required", eventType: "geo.content.staged", title: "Draft added to Webflow", message: `${c.title}: publish it from Webflow, then mark it published here.`, href: `/p/${p.id}/content/${c.id}` });
    }
  } catch (e) {
    await db.update(s.deliveries).set({ state: "failed", failureMessage: (e as Error).message.slice(0, 500) }).where(eq(s.deliveries.id, dl.id));
    await notify({ workspaceId: p.workspaceId, projectId: p.id, category: "error", eventType: "geo.delivery.failed", title: "Publishing failed", message: `${c.title}: ${(e as Error).message.slice(0, 200)}`, href: `/p/${p.id}/content/${c.id}` });
  }
}

export async function markPublished(projectId: string, contentId: string, url: string, actor = "user") {
  const db = await getDb();
  const [c] = await db.select().from(s.content).where(and(eq(s.content.id, contentId), eq(s.content.projectId, projectId)));
  if (!c) throw new DeliveryError("No such content");
  const pid = id("pub");
  await db.insert(s.publications).values({ id: pid, contentId, url });
  await db.update(s.content).set({ state: "published", publishedUrl: url, updatedAt: new Date() }).where(eq(s.content.id, contentId));
  await db.update(s.deliveries).set({ state: "live", publicationId: pid }).where(and(eq(s.deliveries.contentId, contentId), eq(s.deliveries.state, "in_review")));
  if (c.actionId) {
    const ex = await import("@/lib/actions/execute");
    await ex.completeAction(c.actionId, actor, url).catch(() => {});
  }
  return pid;
}

// Follow open pull requests: merged means live (and the action is checked),
// closed without merging means the delivery failed.
export async function pollDeliveries() {
  const db = await getDb();
  const open = await db.select({ dl: s.deliveries, d: s.destinations, c: s.content }).from(s.deliveries).innerJoin(s.destinations, eq(s.destinations.id, s.deliveries.destinationId)).innerJoin(s.content, eq(s.content.id, s.deliveries.contentId)).where(and(eq(s.deliveries.state, "in_review"), eq(s.destinations.platform, "github")));
  for (const { dl, d, c } of open) {
    const token = d.token || process.env.GITHUB_TOKEN;
    if (!token || !d.owner || !d.repo || !dl.prNumber) continue;
    try {
      const st = await github.pullRequestState({ owner: d.owner, repo: d.repo, baseBranch: d.baseBranch ?? "main", token }, dl.prNumber);
      if (st === "merged") await markPublished(c.projectId, c.id, d.publicRoutePattern ? d.publicRoutePattern.replace("{slug}", c.slug) : dl.prUrl!, "github");
      if (st === "closed") await db.update(s.deliveries).set({ state: "failed", failureMessage: "The pull request was closed without merging." }).where(eq(s.deliveries.id, dl.id));
    } catch (e) {
      console.warn("[delivery] poll:", (e as Error).message);
    }
  }
}

const MERGE_DEPLOY_WAIT = 10 * 60_000;

// Follow open pull requests for page edits and technical fixes: a merge
// completes the action so it starts being measured; a pull request closed
// without merging is recorded and the action is left for a person to decide.
export async function pollSiteChanges() {
  const db = await getDb();
  const ex = await import("@/lib/actions/execute");
  const open = await db
    .select({ ch: s.siteChanges, d: s.destinations })
    .from(s.siteChanges)
    .innerJoin(s.destinations, and(eq(s.destinations.projectId, s.siteChanges.projectId), eq(s.destinations.platform, "github")))
    .where(eq(s.siteChanges.status, "in_review"));
  for (const { ch, d } of open) {
    const token = d.token || process.env.GITHUB_TOKEN;
    // The pull request lives where it was opened, even if the project has
    // since been pointed at another repository
    const [owner, repo] = ch.repository?.includes("/") ? ch.repository.split("/") : [d.owner, d.repo];
    if (!token || !owner || !repo || !ch.prNumber) continue;
    try {
      const st = await github.pullRequestState({ owner, repo, baseBranch: ch.baseBranch ?? d.baseBranch ?? "main", token }, ch.prNumber);
      if (st === "open") continue;
      const inReview = and(eq(s.siteChanges.id, ch.id), eq(s.siteChanges.status, "in_review"));
      if (st === "merged") {
        // Completing first and flagging the change second means a failure in between is retried on the next poll
        if (ch.actionId) await ex.completeAction(ch.actionId, "github", null, MERGE_DEPLOY_WAIT).catch((e) => { if (!(e instanceof ex.ActionError)) throw e; });
        await db.update(s.siteChanges).set({ status: "merged", updatedAt: new Date() }).where(inReview);
      } else {
        const closed = await db.update(s.siteChanges).set({ status: "closed", failureMessage: "The pull request was closed without merging.", updatedAt: new Date() }).where(inReview).returning({ id: s.siteChanges.id });
        if (closed.length && ch.actionId) await ex.logEvent(ch.actionId, "pr_closed", "github", "The pull request was closed without merging");
      }
    } catch (e) {
      console.warn("[delivery] site change poll:", (e as Error).message);
    }
  }
}

// Automatic publishing: on the destination's cadence, ship the oldest
// reviewed draft that has no blocking findings.
export async function runAutoPublish() {
  const db = await getDb();
  const due = await db.select().from(s.destinations).where(and(eq(s.destinations.autoPublish, true), lte(s.destinations.nextAutoPublishAt, new Date())));
  for (const d of due) {
    const next = new Date(Date.now() + (d.publishCadence === "daily" ? 1 : 7) * 86_400_000);
    await db.update(s.destinations).set({ nextAutoPublishAt: next }).where(eq(s.destinations.id, d.id));
    const drafts = await db.select({ c: s.content, r: s.contentRevisions }).from(s.content).innerJoin(s.contentRevisions, eq(s.contentRevisions.id, s.content.currentRevisionId)).where(and(eq(s.content.projectId, d.projectId), eq(s.content.state, "draft"), isNull(s.content.discardedAt), isNull(s.content.prUrl))).orderBy(asc(s.content.createdAt));
    const pick = drafts.find((x) => !x.r.findings.some((f) => f.severity === "blocking"));
    if (pick) await publish(d.projectId, pick.c.id, d.id, { now: true }, true).catch((e) => console.warn("[autopublish]", (e as Error).message));
  }
}

export async function contentDeliveries(contentId: string) {
  const db = await getDb();
  return db.select().from(s.deliveries).where(eq(s.deliveries.contentId, contentId)).orderBy(desc(s.deliveries.createdAt));
}
