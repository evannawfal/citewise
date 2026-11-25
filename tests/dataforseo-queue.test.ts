import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

// A scan through the DataForSEO task queue: submit, poll while pending, poll
// when ready, then the run is finalized. Runs on a throwaway embedded database.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "citewise-dfs-"));
process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.CHATGPT_SOURCE;
delete process.env.DATAFORSEO_CHATGPT_METHOD;
process.env.DATAFORSEO_LOGIN = "login";
process.env.DATAFORSEO_PASSWORD = "pass";

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ChatGPT via the DataForSEO queue", () => {
  it("submits once, polls until ready, and finalizes the run", { timeout: 60_000 }, async () => {
    const posted: Record<string, unknown>[] = [];
    let polls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const env = (tasks: unknown[]) => new Response(JSON.stringify({ status_code: 20000, status_message: "Ok.", tasks }));
        if (url.includes("/task_post")) {
          posted.push(...JSON.parse(String(init!.body)));
          return env([{ id: "task-1", status_code: 20100, status_message: "Task Created.", cost: 0.0024, result: null }]);
        }
        if (url.includes("/task_get/advanced/task-1")) {
          polls++;
          if (polls === 1) return env([{ id: "task-1", status_code: 40602, status_message: "Task In Queue.", result: null }]);
          return env([
            {
              id: "task-1",
              status_code: 20000,
              status_message: "Ok.",
              cost: 0,
              result: [{ model: "gpt-5", markdown: "Teams like [Acmeless](https://acmeless.io) and Ledgerline.", sources: [{ url: "https://acmeless.io", title: "Acmeless" }] }],
            },
          ]);
        }
        return new Response("not mocked", { status: 500 });
      }),
    );

    const { getDb, schema: s } = await import("@/db");
    const { eq, sql } = await import("drizzle-orm");
    const { createProject } = await import("@/lib/services/projects");
    const { createRun } = await import("@/lib/scans");
    const { claim, complete } = await import("@/lib/jobs/queue");
    const { handle } = await import("@/lib/jobs/worker");
    const db = await getDb();

    await db.insert(s.workspaces).values({ id: "ws_t", name: "T", plan: { promptCap: 10, cadence: "manual", platforms: ["chatgpt"], monthlyCredits: 0, claudeAddon: false } });
    const pid = await createProject({ workspaceId: "ws_t", name: "Acmeless", domain: "acmeless.io", market: "United States", locale: "en-US", competitors: [{ name: "Ledgerline" }], prompts: [{ text: "best bookkeeping software for agencies" }], platforms: ["chatgpt"] });
    await db.update(s.projects).set({ setupState: "active" }).where(eq(s.projects.id, pid));

    const { runId } = await createRun(pid, "manual");
    const step = async () => {
      // Skip the poll delay
      await db.execute(sql`update jobs set run_after = now() where status = 'queued'`);
      for (const q of ["collect", "finalize_run"] as const) for (const j of await claim(q, 10)) await handle(j).then(() => complete(j.id));
    };

    await step(); // submit
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ priority: 2, keyword: "best bookkeeping software for agencies" });
    let [ans] = await db.select().from(s.answers).where(eq(s.answers.runId, runId));
    expect(ans.status).toBe("running");
    expect((ans.raw as { pendingTask: { taskId: string } }).pendingTask.taskId).toBe("task-1");

    await step(); // still in queue
    [ans] = await db.select().from(s.answers).where(eq(s.answers.runId, runId));
    expect(ans.status).toBe("running");

    await step(); // ready
    await step(); // finalize
    [ans] = await db.select().from(s.answers).where(eq(s.answers.runId, runId));
    expect(ans.status).toBe("succeeded");
    expect(ans.model).toBe("chatgpt-app:gpt-5");
    expect(ans.costUsd).toBeCloseTo(0.0024);
    expect(posted).toHaveLength(1);

    const [run] = await db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.id, runId));
    expect(run.status).toBe("complete");
    const mentions = await db.select().from(s.mentions).where(eq(s.mentions.answerId, ans.id));
    expect(mentions.length).toBeGreaterThan(0);
  });
});
