import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PermanentProviderError, VendorAccountError } from "@/lib/providers/types";

// What a scan does when a vendor refuses the account. Every vendor reply is
// made up here, on a throwaway embedded database.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vayl-rel-"));
process.env.PGLITE_DIR = dir;
for (const k of ["DATABASE_URL", "VERCEL", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GEMINI_MODEL", "PERPLEXITY_API_KEY", "COPILOT_DATA_URL", "CHATGPT_SOURCE", "BRIGHTDATA_MONTHLY_LIMIT", "DATAFORSEO_CHATGPT_METHOD"]) delete process.env[k];

const FIVE = ["chatgpt", "gemini", "google_ai_overview", "google_ai_mode", "copilot"] as const;
type Reply = { json: unknown; status?: number };
let urls: string[] = [];
const serve = (reply: (url: string) => Reply) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      const r = reply(url);
      return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
    }),
  );
const count = (part: string) => urls.filter((u) => u.includes(part)).length;
const dfsBalance = (balance: number): Reply => ({ json: { status_code: 20000, status_message: "Ok.", tasks: [{ id: "u", status_code: 20000, status_message: "Ok.", result: [{ money: { balance } }] }] } });
const brightAccount = (url: string, left: number, balance: number): Reply | null =>
  url.includes("/trials/free_tier") ? { json: { is_enabled: true, included_credits: 5000, used_credits: 5000 - left, left_credits: left } } : url.includes("/customer/balance") ? { json: { balance, credit: 0, prepayment: 0 } } : null;

const useBrightData = () => {
  vi.stubEnv("BRIGHTDATA_API_KEY", "key");
  vi.stubEnv("BRIGHTDATA_SERP_ZONE", "zone");
};
const useDataForSeo = () => {
  vi.stubEnv("DATAFORSEO_LOGIN", "l");
  vi.stubEnv("DATAFORSEO_PASSWORD", "p");
};

async function project(platforms?: readonly (typeof FIVE)[number][], prompts = 6) {
  const { getDb, schema: s } = await import("@/db");
  const { eq } = await import("drizzle-orm");
  const { createProject } = await import("@/lib/services/projects");
  const { DEFAULT_PLAN } = await import("@/lib/plans");
  const db = await getDb();
  const ws = `ws_${Math.random().toString(36).slice(2)}`;
  await db.insert(s.workspaces).values({ id: ws, name: "R", plan: DEFAULT_PLAN });
  const pid = await createProject({ workspaceId: ws, name: "Wave", domain: "wave.com", market: "Canada", locale: "en-CA", competitors: [], prompts: Array.from({ length: prompts }, (_, i) => ({ text: `question number ${i}` })), platforms: platforms ? [...platforms] : undefined });
  await db.update(s.projects).set({ setupState: "active" }).where(eq(s.projects.id, pid));
  return { db, s, eq, pid };
}

async function work() {
  const { getDb } = await import("@/db");
  const { sql } = await import("drizzle-orm");
  const { claim, complete, fail } = await import("@/lib/jobs/queue");
  const { handle } = await import("@/lib/jobs/worker");
  const db = await getDb();
  for (let i = 0; i < 6; i++) {
    await db.execute(sql`update jobs set run_after = now() where status = 'queued'`);
    for (const q of ["collect", "finalize_run"] as const) for (const j of await claim(q, 50)) await handle(j).then(() => complete(j.id), (e) => fail(j, e));
  }
}

beforeEach(() => void (urls = []));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a new project", () => {
  it("asks five engines through Bright Data, even with DataForSEO connected", { timeout: 60_000 }, async () => {
    useBrightData();
    useDataForSeo();
    serve(() => ({ json: {}, status: 403 }));
    const { db, s, eq, pid } = await project(undefined, 24);
    const { createRun } = await import("@/lib/scans");
    const { runId, expectedTotal } = await createRun(pid, "manual");
    const [run] = await db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.id, runId));
    expect([...run.platforms].sort()).toEqual([...FIVE].sort());
    expect(Object.values(run.settings.models).every((m) => m.endsWith("-brightdata"))).toBe(true);
    expect(expectedTotal).toBe(120);
    await db.delete(s.jobs);
  });
});

describe("a vendor that refuses the account", () => {
  it("is asked once, while other sources carry on", { timeout: 60_000 }, async () => {
    useBrightData();
    serve((url) => brightAccount(url, 5000, 0) ?? (url.includes("/trigger") ? { json: "Account is suspended", status: 402 } : { json: { general: {}, organic: [] } }));
    const { db, s, eq, pid } = await project(["chatgpt", "gemini", "google_ai_overview"]);
    const { createRun } = await import("@/lib/scans");
    const { runId } = await createRun(pid, "manual");
    await work();
    expect(count("/trigger")).toBe(1);
    const rows = await db.select().from(s.answers).where(eq(s.answers.runId, runId));
    expect(rows.filter((r) => r.platform === "google_ai_overview").every((r) => r.status === "succeeded_no_citations")).toBe(true);
    expect(rows.filter((r) => r.platform !== "google_ai_overview").every((r) => r.status === "failed")).toBe(true);
    expect(rows.filter((r) => r.error?.startsWith("Not asked: Bright Data HTTP 402"))).toHaveLength(11);
    const [run] = await db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.id, runId));
    expect(run.status).toBe("partial");
  });

  it("tells the owner why a scheduled scan failed", { timeout: 60_000 }, async () => {
    useDataForSeo();
    serve((url) => (url.includes("user_data") ? dfsBalance(5) : { json: { status_code: 40200, status_message: "Payment Required.", tasks: null } }));
    const { db, s, eq, pid } = await project(["chatgpt"]);
    const { createRun } = await import("@/lib/scans");
    await createRun(pid, "schedule");
    await work();
    expect(count("/task_post")).toBe(1);
    const [n] = await db.select().from(s.notifications).where(eq(s.notifications.projectId, pid));
    expect(n).toMatchObject({ category: "error", eventType: "geo.scan.failed", title: "Wave: scheduled scan failed" });
    expect(n.message).toContain("None of the 6 answers could be collected. DataForSEO 40200: Payment Required.");
    expect(n.message).toContain("The next scan is due");
  });

  it("sorts DataForSEO codes into account, question and passing errors", async () => {
    useDataForSeo();
    const { dataForSeoChatGptAdapter: a } = await import("@/lib/providers/dataforseo");
    const opts = { locale: "en-US", market: "United States" };
    const inTask = (code: number) => serve(() => ({ json: { status_code: 20000, status_message: "Ok.", tasks: [{ id: "t", status_code: code, status_message: "x", result: null }] } }));
    const onAll = (code: number) => serve(() => ({ json: { status_code: code, status_message: "x", tasks: null } }));
    for (const set of [inTask, onAll]) {
      set(40200);
      await expect(a.submit!("q", opts)).rejects.toBeInstanceOf(VendorAccountError);
      // Too many requests a minute, and a failed task: both can work next time
      for (const code of [40202, 40103]) {
        set(code);
        await expect(a.submit!("q", opts)).rejects.not.toBeInstanceOf(PermanentProviderError);
      }
    }
  });
});

describe("the check before a scan", () => {
  it("refuses a scan the vendor account cannot pay for", { timeout: 60_000 }, async () => {
    const { createRun, PreflightError } = await import("@/lib/scans");
    useDataForSeo();
    serve(() => dfsBalance(0));
    const { db, s, eq, pid } = await project(["chatgpt"]);
    await expect(createRun(pid, "manual")).rejects.toBeInstanceOf(PreflightError);
    await expect(createRun(pid, "manual")).rejects.toThrow("ChatGPT: the DataForSEO balance is US$0.00");

    useBrightData();
    serve((url) => brightAccount(url, 2, 0)!);
    await expect(createRun(pid, "manual")).rejects.toThrow("Bright Data has 2 free answers and US$0.00 left, and this scan needs 6");
    serve(() => ({ json: "Invalid credentials", status: 401 }));
    await expect(createRun(pid, "manual")).rejects.toThrow("Bright Data rejected the API key");
    expect(await db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.projectId, pid))).toHaveLength(0);
    expect(count("/task_post") + count("/trigger")).toBe(0);

    // Money covers what the free answers do not
    serve((url) => brightAccount(url, 2, 1)!);
    expect((await createRun(pid, "manual")).expectedTotal).toBe(6);
    await db.delete(s.jobs);
  });

  it("does not block a scan it cannot check", { timeout: 60_000 }, async () => {
    useBrightData();
    const { createRun } = await import("@/lib/scans");
    // A key made only for collecting answers cannot read the balance
    serve(() => ({ json: "Your API key lacks the required permissions", status: 403 }));
    const a = await project(["chatgpt"]);
    expect((await createRun(a.pid, "manual")).expectedTotal).toBe(6);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("network down"))));
    const b = await project(["chatgpt"]);
    expect((await createRun(b.pid, "manual")).expectedTotal).toBe(6);
    await b.db.delete(b.s.jobs);
  });

  it("says which keys are missing", { timeout: 60_000 }, async () => {
    const { createRun } = await import("@/lib/scans");
    const { pid } = await project(["chatgpt"]);
    await expect(createRun(pid, "manual")).rejects.toThrow("ChatGPT needs BRIGHTDATA_API_KEY");
  });

  it("tells the owner once a day when a scheduled scan is refused", { timeout: 60_000 }, async () => {
    useDataForSeo();
    serve(() => dfsBalance(0));
    const { db, s, eq, pid } = await project(["chatgpt"]);
    const { schedule } = await import("@/lib/jobs/worker");
    for (let i = 0; i < 2; i++) {
      await db.update(s.projects).set({ nextScanAt: new Date(0) }).where(eq(s.projects.id, pid));
      await schedule();
    }
    const told = await db.select().from(s.notifications).where(eq(s.notifications.projectId, pid));
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ category: "error", eventType: "geo.scan.blocked", title: "Wave: scheduled scan did not start" });
    expect(await db.select().from(s.visibilityRuns).where(eq(s.visibilityRuns.projectId, pid))).toHaveLength(0);
  });
});
