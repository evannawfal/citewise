import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

// Stuck jobs, merged pull requests, sent-pitch re-checks and unchecked claims,
// on a throwaway embedded database with GitHub stubbed.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "citewise-loop-"));
process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
delete process.env.GITHUB_TOKEN;

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const prState: Record<number, { state: string; merged: boolean } | "error"> = {};

async function seed() {
  const { getDb, schema: s } = await import("@/db");
  const { eq } = await import("drizzle-orm");
  const { createProject } = await import("@/lib/services/projects");
  const db = await getDb();
  await db.insert(s.workspaces).values({ id: "ws_l", name: "L", plan: { promptCap: 10, cadence: "manual", platforms: ["chatgpt"], monthlyCredits: 0, claudeAddon: false } });
  const pid = await createProject({ workspaceId: "ws_l", name: "Acmeless", domain: "acmeless.io", market: "United States", locale: "en-US", competitors: [], prompts: [{ text: "best bookkeeping software" }], platforms: ["chatgpt"] });
  await db.update(s.projects).set({ setupState: "active" }).where(eq(s.projects.id, pid));
  return { db, s, pid };
}

const action = (s: typeof import("@/db").schema, pid: string, id: string, extra: Partial<typeof import("@/db").schema.actions.$inferInsert> = {}) => ({
  id,
  projectId: pid,
  fingerprint: `fp:${id}`,
  kind: "page_edit" as const,
  problem: "weak_page" as never,
  title: id,
  why: "why",
  impact: "high" as const,
  score: 1,
  rank: 1,
  evidence: { answerIds: [], citationIds: [], urls: [] },
  completionToken: `tok_${id}`,
  ...extra,
});

describe("closing the loop", () => {
  it("fails a stale job that used every attempt and requeues the rest", { timeout: 60_000 }, async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const m = /\/pulls\/(\d+)$/.exec(url);
      const st = m ? prState[Number(m[1])] : undefined;
      if (!st || st === "error") return new Response("boom", { status: 500 });
      return new Response(JSON.stringify(st));
    }));
    const { db, s } = await seed();
    const { recoverStale } = await import("@/lib/jobs/queue");
    const old = new Date(Date.now() - 20 * 60_000);
    await db.insert(s.jobs).values([
      { id: "job_spent", queue: "research", payload: {}, status: "running", attempts: 4, maxAttempts: 4, lockedAt: old },
      { id: "job_fresh", queue: "research", payload: {}, status: "running", attempts: 1, maxAttempts: 4, lockedAt: old },
      { id: "job_live", queue: "research", payload: {}, status: "running", attempts: 4, maxAttempts: 4, lockedAt: new Date() },
    ]);
    await recoverStale();
    const rows = Object.fromEntries((await db.select().from(s.jobs)).map((j) => [j.id, j]));
    expect(rows.job_spent.status).toBe("failed");
    expect(rows.job_spent.error).toMatch(/last attempt/);
    expect(rows.job_fresh.status).toBe("queued");
    expect(rows.job_live.status).toBe("running");
  });

  it("completes an action once when its pull request merges, and survives a failing repository", { timeout: 60_000 }, async () => {
    const { getDb, schema: s } = await import("@/db");
    const db = await getDb();
    const [p] = await db.select().from(s.projects);
    await db.insert(s.destinations).values({ id: "dst_l", projectId: p.id, platform: "github", owner: "o", repo: "r", token: "t" });
    await db.insert(s.actions).values([action(s, p.id, "act_merged", { status: "in_progress" }), action(s, p.id, "act_closed", { status: "in_progress" }), action(s, p.id, "act_err", { status: "in_progress" }), action(s, p.id, "act_open", { status: "in_progress" })]);
    await db.insert(s.siteChanges).values([
      { id: "ch_merged", projectId: p.id, actionId: "act_merged", status: "in_review", prNumber: 1 },
      { id: "ch_closed", projectId: p.id, actionId: "act_closed", status: "in_review", prNumber: 2 },
      { id: "ch_err", projectId: p.id, actionId: "act_err", status: "in_review", prNumber: 3 },
      { id: "ch_open", projectId: p.id, actionId: "act_open", status: "in_review", prNumber: 4 },
    ]);
    prState[1] = { state: "closed", merged: true };
    prState[2] = { state: "closed", merged: false };
    prState[3] = "error";
    prState[4] = { state: "open", merged: false };
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const { pollSiteChanges } = await import("@/lib/content/delivery");
    await pollSiteChanges();
    await pollSiteChanges();

    const act = Object.fromEntries((await db.select().from(s.actions)).map((a) => [a.id, a]));
    const ch = Object.fromEntries((await db.select().from(s.siteChanges)).map((c) => [c.id, c]));
    expect(act.act_merged.status).toBe("done");
    expect(ch.ch_merged.status).toBe("merged");
    expect(act.act_closed.status).toBe("in_progress");
    expect(ch.ch_closed.status).toBe("closed");
    expect(act.act_err.status).toBe("in_progress");
    expect(ch.ch_err.status).toBe("in_review");
    expect(ch.ch_open.status).toBe("in_review");

    const ev = await db.select().from(s.actionEvents);
    expect(ev.filter((e) => e.actionId === "act_merged" && e.kind === "done")).toHaveLength(1);
    expect(ev.filter((e) => e.actionId === "act_closed" && e.kind === "pr_closed")).toHaveLength(1);
    const verifies = (await db.select().from(s.jobs)).filter((j) => j.queue === "verify_action" && (j.payload as { actionId: string }).actionId === "act_merged");
    expect(verifies).toHaveLength(1);
  });

  it("queues sent-pitch re-checks only when due and not already queued", { timeout: 60_000 }, async () => {
    const { getDb, schema: s } = await import("@/db");
    const db = await getDb();
    const [p] = await db.select().from(s.projects);
    await db.insert(s.actions).values([
      action(s, p.id, "act_s_old", { status: "sent", kind: "outreach" }),
      action(s, p.id, "act_s_new", { status: "sent", kind: "outreach" }),
      action(s, p.id, "act_s_ancient", { status: "sent", kind: "outreach" }),
    ]);
    const ago = (d: number) => new Date(Date.now() - d * 86_400_000);
    await db.insert(s.actionEvents).values([
      { id: "aev_1", actionId: "act_s_old", kind: "sent", actor: "u", createdAt: ago(5) },
      { id: "aev_2", actionId: "act_s_new", kind: "sent", actor: "u", createdAt: ago(1) },
      { id: "aev_3", actionId: "act_s_ancient", kind: "sent", actor: "u", createdAt: ago(120) },
    ]);
    const { queueSentRechecks } = await import("@/lib/actions/execute");
    await queueSentRechecks();
    await queueSentRechecks();
    const queued = (await db.select().from(s.jobs)).filter((j) => j.queue === "verify_action").map((j) => (j.payload as { actionId: string }).actionId);
    expect(queued.filter((x) => x === "act_s_old")).toHaveLength(1);
    expect(queued).not.toContain("act_s_new");
    expect(queued).not.toContain("act_s_ancient");
  });

  it("keeps a sent pitch as sent when the brand is not on the page yet", { timeout: 60_000 }, async () => {
    const { getDb, schema: s } = await import("@/db");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    await db.update(s.actions).set({ targetUrl: "https://93.184.216.34/list" }).where(eq(s.actions.id, "act_s_old"));
    const { verifyAction } = await import("@/lib/actions/execute");
    await verifyAction("act_s_old");
    const [a] = await db.select().from(s.actions).where(eq(s.actions.id, "act_s_old"));
    expect(a.status).toBe("sent");
    expect(a.checkNote).toMatch(/Could not check|does not appear/);
    const ev = await db.select().from(s.actionEvents).where(eq(s.actionEvents.actionId, "act_s_old"));
    expect(ev.some((e) => e.kind === "rechecked")).toBe(true);
  });

  it("refuses to publish a draft that still has [VERIFY] markers", { timeout: 60_000 }, async () => {
    const { getDb, schema: s } = await import("@/db");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const [p] = await db.select().from(s.projects);
    await db.insert(s.content).values({ id: "cnt_1", projectId: p.id, title: "T", slug: "t", state: "draft" });
    await db.insert(s.contentRevisions).values({ id: "rev_1", contentId: "cnt_1", source: "jam", bodyMarkdown: "Fast [VERIFY: 40% faster] and cheap [VERIFY: under $5].", findings: [] });
    await db.update(s.content).set({ currentRevisionId: "rev_1" }).where(eq(s.content.id, "cnt_1"));
    const { publish, DeliveryError } = await import("@/lib/content/delivery");
    await expect(publish(p.id, "cnt_1", "dst_l", { now: true })).rejects.toThrow(/2 claims/);
    await expect(publish(p.id, "cnt_1", "dst_l", { now: true })).rejects.toBeInstanceOf(DeliveryError);
    await db.insert(s.contentRevisions).values({ id: "rev_2", contentId: "cnt_1", source: "user", bodyMarkdown: "Checked copy.", findings: [] });
    await db.update(s.content).set({ currentRevisionId: "rev_2" }).where(eq(s.content.id, "cnt_1"));
    await expect(publish(p.id, "cnt_1", "dst_l", { now: true })).resolves.toMatch(/^dlv_/);
  });
});
