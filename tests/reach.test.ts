import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isOptOutReply } from "@/lib/outreach/optout";

// Text from an earlier email of ours that mentions unsubscribing; quoted under a reply it must not count.
const OPT_OUT_LINE = 'If you would rather not hear from me again, reply "unsubscribe" and I will stop.';
import { measureSummary, type MeasureFacts } from "@/lib/workflows/summary";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "citewise-reach-"));
process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
process.env.WORKER_SECRET = "";

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

// Gmail is never called: sending and reading threads are stubs, and the pure
// helpers (headers, quoting, text extraction) stay real.
const sent: string[] = [];
let sendImpl: () => Promise<{ id: string; threadId: string }> = async () => ({ id: "gm1", threadId: "th1" });
let threadImpl: () => Promise<{ id: string; messages: unknown[] }> = async () => ({ id: "th1", messages: [] });
vi.mock("@/lib/outreach/gmail", async (orig) => {
  const real = await orig<typeof import("@/lib/outreach/gmail")>();
  return {
    ...real,
    messageIdHeader: vi.fn(async () => null),
    send: vi.fn(async (_c: string, raw: string) => {
      sent.push(raw);
      return sendImpl();
    }),
    thread: vi.fn(async () => threadImpl()),
  };
});

describe("opt-out replies", () => {
  it("catches plain requests to stop", () => {
    for (const t of [
      "Unsubscribe",
      "Please unsubscribe me.",
      "unsubscribed",
      "Remove me from your list",
      "Please remove my email address.",
      "Stop emailing me",
      "Hi, please stop contacting us. Thanks",
      "We would like to opt out.",
      "Opt me out please",
      "Take me off this list",
      "Don't email me again",
      "Do not contact me",
      "Please stop sending me these emails",
      "STOP",
      "Stop.",
      "Please stop",
    ])
      expect(isOptOutReply(t), t).toBe(true);
  });

  it("reads the reply's own opening lines, not the history under it", () => {
    const quoted = `Sounds interesting, can we talk Thursday?\n\nOn Tue, Mar 3, 2026 at 9:14 AM Sam <sam@brand.com> wrote:\n> Hi Alex,\n>\n> ${OPT_OUT_LINE}`;
    expect(isOptOutReply(quoted)).toBe(false);
    expect(isOptOutReply(`Unsubscribe\n\nOn Tue, Mar 3, 2026 at 9:14 AM Sam <sam@brand.com> wrote:\n> Hi`)).toBe(true);
    expect(isOptOutReply(`Thanks, will look.\n> ${OPT_OUT_LINE}`)).toBe(false);
    expect(isOptOutReply(`Thanks.\n\n-----Original Message-----\nreply "unsubscribe" and I will stop`)).toBe(false);
    expect(isOptOutReply(`Thanks.\n\nOn Tue, Mar 3, 2026 at 9:14 AM\nSam wrote:\n${OPT_OUT_LINE}`)).toBe(false);
  });

  it("does not match ordinary sentences", () => {
    for (const t of [
      "",
      "   ",
      "Yes, send me the details.",
      "We had to stop the campaign last quarter but are open to this one.",
      "Stop by our booth on Thursday and we can talk.",
      "Can you remove me from the cc on the thread with legal?",
      "Please remove me from this thread, I am not the right person. Try dana@brand.com.",
      "I subscribe to your newsletter already.",
      "Not now, try me next quarter.",
      "Our team will stop sending reports to clients in April, which is why I am interested.",
      "Who handles opt-in at your end?",
      "Sure. Stop me if you have heard this: we already use a tool for it.",
    ])
      expect(isOptOutReply(t), t).toBe(false);
  });

  it("ignores a very long message that merely mentions it", () => {
    expect(isOptOutReply(`${"We looked at this closely and have many questions. ".repeat(20)}unsubscribe`)).toBe(false);
  });
});

describe("weekly summary line", () => {
  const base: MeasureFacts = { rangeDays: 7, inScope: 200, hasPrior: true, visibility: { num: 46, den: 200, pct: 23 }, visibilityDelta: 2.14, deltaVsBaseline: 4, rank: 3, companiesNamed: 9, leader: { name: "Acme", pct: 41, isBrand: false } };

  it("carries sample size, change, rank and leader", () => {
    expect(measureSummary(base)).toBe("Visibility 23.0% (46 of 200 answers), +2.1 pts vs the previous 7 days, +4 pts since baseline. Ranked 3 of 9 companies named. Leader: Acme (41.0%).");
  });

  it("handles a loss, no change, a first run and a brand in the lead", () => {
    expect(measureSummary({ ...base, visibilityDelta: -1.5, deltaVsBaseline: null, leader: { name: "Us", pct: 23, isBrand: true } })).toBe("Visibility 23.0% (46 of 200 answers), -1.5 pts vs the previous 7 days, baseline set. Ranked 3 of 9 companies named. You lead.");
    expect(measureSummary({ ...base, visibilityDelta: 0 })).toContain("no change vs the previous 7 days");
    expect(measureSummary({ ...base, hasPrior: false, visibilityDelta: null })).toContain("no earlier period to compare with");
  });

  it("says so plainly when there is no data", () => {
    const line = measureSummary({ ...base, inScope: 0, visibility: { num: 0, den: 0, pct: null }, visibilityDelta: null, rank: null, companiesNamed: 0, leader: null });
    expect(line).toMatch(/^No answers were collected in the last 7 days/);
    expect(line).not.toMatch(/0\.0%|0 of 0/);
  });
});

describe("outreach sending and opt-out sync", () => {
  let wid: string;
  let pid: string;
  let userId: string;
  let inboxId: string;
  let campaignId: string;

  const gmailMsg = (id: string, from: string, text: string, at: number) => ({
    id,
    threadId: "th1",
    internalDate: String(at),
    payload: { mimeType: "text/plain", body: { data: Buffer.from(text).toString("base64url") }, headers: [{ name: "From", value: from }, { name: "To", value: "x" }] },
  });

  async function seed() {
    const { getDb, schema: s } = await import("@/db");
    const { findOrCreateUser, ensureWorkspace } = await import("@/lib/auth");
    const { createDemoProject } = await import("@/lib/services/projects");
    const { id } = await import("@/lib/ids");
    const db = await getDb();
    const u = await findOrCreateUser(`owner-${Math.random().toString(36).slice(2)}@example.com`);
    userId = u.id;
    wid = await ensureWorkspace(u.id, "W");
    pid = await createDemoProject(wid);
    const cid = id("gcn");
    await db.insert(s.googleConnections).values({ id: cid, workspaceId: wid, userId, purpose: "gmail", email: "sam@brand.com", scopes: "x", refreshToken: "t" });
    inboxId = id("ibx");
    await db.insert(s.inboxes).values({ id: inboxId, workspaceId: wid, connectionId: cid, email: "sam@brand.com", provider: "workspace", dailyCap: 50 });
    campaignId = id("cmp");
    await db.insert(s.campaigns).values({ id: campaignId, projectId: pid, name: "A", goal: "g", inboxIds: [inboxId], status: "active" });
  }

  async function contact(email: string) {
    const { getDb, schema: s } = await import("@/db");
    const { id } = await import("@/lib/ids");
    const db = await getDb();
    const cid = id("con");
    await db.insert(s.contacts).values({ id: cid, workspaceId: wid, email, source: "manual" });
    return cid;
  }

  async function message(contactId: string, status: "scheduled" | "approved" | "draft" | "sent", over: Record<string, unknown> = {}, cmp = campaignId) {
    const { getDb, schema: s } = await import("@/db");
    const { id } = await import("@/lib/ids");
    const db = await getDb();
    const mid = id("out");
    await db.insert(s.outreachMessages).values({ id: mid, campaignId: cmp, contactId, status, subject: "Hello", body: "Hi", inboxId, scheduledAt: new Date(Date.now() - 1000), ...over });
    return mid;
  }

  async function row(mid: string) {
    const { getDb, schema: s } = await import("@/db");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    return (await db.select().from(s.outreachMessages).where(eq(s.outreachMessages.id, mid)))[0];
  }

  beforeEach(() => {
    sent.length = 0;
    sendImpl = async () => ({ id: "gm1", threadId: "th1" });
  });

  it("sends a scheduled email once even when two runners pick it up", { timeout: 60_000 }, async () => {
    await seed();
    const { sendOne } = await import("@/lib/outreach/campaigns");
    const mid = await message(await contact("alex@x.com"), "scheduled");
    await Promise.all([sendOne(mid), sendOne(mid)]);
    await sendOne(mid);
    expect(sent).toHaveLength(1);
    const r = await row(mid);
    expect(r.status).toBe("sent");
    expect(r.error).toBeNull();
    expect(r.gmailMessageId).toBe("gm1");
  });

  it("leaves a visible failure when Gmail errors, and does not resend on retry", async () => {
    const { sendOne } = await import("@/lib/outreach/campaigns");
    const mid = await message(await contact("bo@x.com"), "scheduled");
    sendImpl = async () => {
      throw new Error("Gmail answered 429");
    };
    await expect(sendOne(mid)).rejects.toThrow(/429/);
    expect((await row(mid)).status).toBe("failed");
    expect((await row(mid)).error).toMatch(/429/);
    sendImpl = async () => ({ id: "gm2", threadId: "th2" });
    await sendOne(mid);
    expect(sent).toHaveLength(1);
  });

  it("does not send to someone who opted out", async () => {
    const { getDb, schema: s } = await import("@/db");
    const { eq } = await import("drizzle-orm");
    const { sendOne } = await import("@/lib/outreach/campaigns");
    const cid = await contact("cy@x.com");
    await (await getDb()).update(s.contacts).set({ unsubscribedAt: new Date() }).where(eq(s.contacts.id, cid));
    const mid = await message(cid, "scheduled");
    await sendOne(mid);
    expect(sent).toHaveLength(0);
    expect((await row(mid)).status).toBe("skipped");
  });

  async function thread(contactId: string, subject = "Hello") {
    const { getDb, schema: s } = await import("@/db");
    const { eq } = await import("drizzle-orm");
    const { id } = await import("@/lib/ids");
    const db = await getDb();
    const tid = id("ith");
    await db.delete(s.inboxThreads).where(eq(s.inboxThreads.inboxId, inboxId));
    await db.insert(s.inboxThreads).values({ id: tid, inboxId, gmailThreadId: "th1", subject, contactId, campaignId, lastMessageAt: new Date(Date.now() - 3600_000), unread: false });
    return tid;
  }

  it("records an opt-out reply and stops the person's waiting emails in every campaign", { timeout: 60_000 }, async () => {
    const { getDb, schema: s } = await import("@/db");
    const { id } = await import("@/lib/ids");
    const { eq } = await import("drizzle-orm");
    const { syncInbox } = await import("@/lib/outreach/campaigns");
    const db = await getDb();
    const cid = await contact("dee@x.com");
    const other = id("cmp");
    await db.insert(s.campaigns).values({ id: other, projectId: pid, name: "B", goal: "g", inboxIds: [inboxId], status: "active" });
    const first = await message(cid, "sent", { gmailThreadId: "th1", sentAt: new Date(Date.now() - 7200_000) });
    const later = await message(cid, "scheduled", { step: 2 });
    const elsewhere = await message(cid, "approved", {}, other);
    const drafting = await message(cid, "draft", {}, other);
    const bystander = await message(await contact("eve@x.com"), "scheduled");
    await thread(cid);
    const now = Date.now();
    threadImpl = async () => ({ id: "th1", messages: [gmailMsg("m1", "Sam <sam@brand.com>", "Hi", now - 7200_000), gmailMsg("m2", "Dee <dee@x.com>", `Please unsubscribe me.\n\nOn Tue, Mar 3, 2026 at 9:14 AM Sam <sam@brand.com> wrote:\n> ${OPT_OUT_LINE}`, now - 600_000)] });

    await syncInbox(inboxId);
    await syncInbox(inboxId);

    const [c] = await db.select().from(s.contacts).where(eq(s.contacts.id, cid));
    expect(c.unsubscribedAt).toBeInstanceOf(Date);
    expect((await row(first)).status).toBe("replied");
    for (const mid of [later, elsewhere, drafting]) {
      const r = await row(mid);
      expect(r.status).toBe("skipped");
      expect(r.skipReason).toBe("They asked to opt out");
    }
    expect((await row(bystander)).status).toBe("scheduled");
  });

  it("does not opt anyone out for an ordinary reply that quotes our opt-out line, or for a colleague's answer", async () => {
    const { getDb, schema: s } = await import("@/db");
    const { eq } = await import("drizzle-orm");
    const { syncInbox } = await import("@/lib/outreach/campaigns");
    const db = await getDb();
    const cid = await contact("fay@x.com");
    await message(cid, "sent", { gmailThreadId: "th1", sentAt: new Date(Date.now() - 7200_000) });
    const waiting = await message(cid, "scheduled", { step: 2 });
    await thread(cid);
    const now = Date.now();
    threadImpl = async () => ({ id: "th1", messages: [gmailMsg("n1", "Fay <fay@x.com>", `Sounds good, call me Thursday.\n\nOn Tue, Mar 3, 2026 at 9:14 AM Sam <sam@brand.com> wrote:\n> ${OPT_OUT_LINE}`, now - 600_000), gmailMsg("n2", "Boss <boss@x.com>", "Unsubscribe", now - 300_000)] });
    await syncInbox(inboxId);
    const [c] = await db.select().from(s.contacts).where(eq(s.contacts.id, cid));
    expect(c.unsubscribedAt).toBeNull();
    expect((await row(waiting)).status).toBe("scheduled");
  });
});
