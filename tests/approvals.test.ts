import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

// The chat agent asks to stop tracking a prompt. The call must not run from
// the model: it waits as an approval, and only the thread's owner (or an
// admin) can let it through, once. Runs on a throwaway embedded database
// with the model step stubbed.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "citewise-apr-"));
process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
delete process.env.ANTHROPIC_API_KEY;
process.env.OPENAI_API_KEY = "test-key";
process.env.WORKER_SECRET = "";

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const steps: { calls: { id: string; name: string; input: Record<string, unknown> }[]; text: string }[] = [];
vi.mock("@/lib/chat/model", () => ({
  modelStep: vi.fn(async () => {
    const next = steps.shift() ?? { calls: [], text: "Done." };
    return { ...next, raw: undefined, searches: 0, codeRuns: 0, model: "stub", costUsd: 0.002, usage: { input: 10, cachedInput: 0, output: 5 } };
  }),
}));

describe("agent tools that change things wait for a person", () => {
  it("holds the call, refuses other members, runs once on approval", { timeout: 60_000 }, async () => {
    const { getDb, schema: s } = await import("@/db");
    const { eq } = await import("drizzle-orm");
    const { findOrCreateUser, ensureWorkspace } = await import("@/lib/auth");
    const { createDemoProject } = await import("@/lib/services/projects");
    const agent = await import("@/lib/chat/agent");
    const { decide } = await import("@/lib/chat/approvals");
    const db = await getDb();

    const owner = await findOrCreateUser("owner@example.com");
    const wid = await ensureWorkspace(owner.id, "W");
    const pid = await createDemoProject(wid);
    const other = await findOrCreateUser("member@example.com");
    await db.insert(s.memberships).values({ workspaceId: wid, userId: other.id, role: "member" });
    const [prompt] = await db.select().from(s.prompts).where(eq(s.prompts.projectId, pid)).limit(1);

    const tid = await agent.createThread({ workspaceId: wid, userId: owner.id, projectId: pid });
    steps.push({ calls: [{ id: "c1", name: "remove_prompt", input: { promptId: prompt.id } }], text: "" }, { calls: [], text: "It is waiting for your approval." });
    await agent.sendMessage(tid, "remove that prompt");
    await agent.runThread(tid);

    const [still] = await db.select().from(s.prompts).where(eq(s.prompts.id, prompt.id));
    expect(still.status).toBe("active");
    const [apr] = await db.select().from(s.chatApprovals).where(eq(s.chatApprovals.threadId, tid));
    expect(apr.status).toBe("pending");
    expect(apr.toolName).toBe("remove_prompt");
    const msgs = await db.select().from(s.chatMessages).where(eq(s.chatMessages.threadId, tid));
    expect(msgs.find((m) => m.role === "tool")?.content).toMatch(/Not run yet/);
    expect(msgs.some((m) => m.attachments.some((a) => a.kind === "approval"))).toBe(true);

    await expect(decide(apr.id, { workspaceId: wid, userId: other.id, role: "member" }, true)).rejects.toThrow(/Only the person/);
    const r = await decide(apr.id, { workspaceId: wid, userId: owner.id, role: "owner" }, true);
    expect(r.ran && r.ok).toBe(true);
    const [after] = await db.select().from(s.prompts).where(eq(s.prompts.id, prompt.id));
    expect(after.status).toBe("archived");
    await expect(decide(apr.id, { workspaceId: wid, userId: owner.id, role: "owner" }, true)).rejects.toThrow(/already decided/);

    // The reply was charged: model time, with a floor of one credit
    const [last] = await db.select().from(s.creditLedger).where(eq(s.creditLedger.refId, tid));
    expect(last?.delta).toBeLessThan(0);
  });
});

describe("approval summaries say what will happen", () => {
  const tool = (name: string, description: string, costNote?: string) => ({ name, description, costNote });

  it("names the thing, counts lists, shows cost, and never cuts without saying so", { timeout: 60_000 }, async () => {
    const { getDb, schema: s } = await import("@/db");
    const { eq } = await import("drizzle-orm");
    const { findOrCreateUser, ensureWorkspace } = await import("@/lib/auth");
    const { createDemoProject } = await import("@/lib/services/projects");
    const { describeApproval } = await import("@/lib/chat/approvals");
    const db = await getDb();

    const owner = await findOrCreateUser("summary-owner@example.com");
    const wid = await ensureWorkspace(owner.id, "Mine");
    const pid = await createDemoProject(wid);
    const stranger = await findOrCreateUser("summary-stranger@example.com");
    const otherWid = await ensureWorkspace(stranger.id, "Theirs");
    const otherPid = await createDemoProject(otherWid);

    const [prompt] = await db.select({ id: s.prompts.id, text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(eq(s.prompts.projectId, pid)).limit(1);
    const removed = await describeApproval(wid, tool("remove_prompt", "Stop tracking a prompt. History is kept."), { promptId: prompt.id });
    expect(removed).toBe(`Delete. Stop tracking a prompt. Prompt: "${prompt.text}".`);
    expect(removed).not.toContain(prompt.id);

    // An id from another workspace is not looked up
    const [theirs] = await db.select({ id: s.prompts.id, text: s.promptVersions.text }).from(s.prompts).innerJoin(s.promptVersions, eq(s.promptVersions.id, s.prompts.currentVersionId)).where(eq(s.prompts.projectId, otherPid)).limit(1);
    const foreign = await describeApproval(wid, tool("remove_prompt", "Stop tracking a prompt."), { promptId: theirs.id });
    expect(foreign).toContain("not found in this workspace");
    expect(foreign).not.toContain(theirs.text);

    const [action] = await db.select({ id: s.actions.id, title: s.actions.title }).from(s.actions).where(eq(s.actions.projectId, pid)).limit(1);
    if (action) {
      const run = await describeApproval(wid, tool("create_action_execution", "Have Citewise do an action. More text.", "about 10 to 65 credits"), { actionId: action.id, mode: "one_shot" });
      expect(run).toBe(`Spend credits. Have Citewise do an action. Cost: about 10 to 65 credits. Plan item: "${action.title}", mode: one_shot.`);
    }

    const send = await describeApproval(wid, tool("approve_campaign_messages", "Approve drafts for sending."), { campaignId: "cmp_missing", messageIds: ["a", "b", "c"], all: false });
    expect(send).toContain("emails: 3 items");
    expect(send).toContain("Campaign: cmp_missing (not found in this workspace)");

    expect(await describeApproval(wid, tool("verify_contacts", "Verify contacts."), { contactIds: ["a"] })).toBe("Spend credits. Verify contacts. contacts: 1 item.");

    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`setting${i}`, `value number ${i} with some length`]));
    const long = await describeApproval(wid, tool("create_workflow", "Create a workflow."), many);
    expect(long).toMatch(/and \d+ more settings not shown here\.$/);
    const shown = (long.match(/setting\d+:/g) ?? []).length;
    expect(shown + Number(/and (\d+) more/.exec(long)![1])).toBe(30);

    const instruction = "x".repeat(900);
    const clipped = await describeApproval(wid, tool("regenerate_content", "Write a draft again."), { instruction });
    expect(clipped).toContain("(700 more characters)");
  });
});

