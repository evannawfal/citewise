import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { brightDataAiModeAdapter, brightDataAiOverviewAdapter, brightDataChatGptAdapter, brightDataCopilotAdapter, countryCode } from "@/lib/providers/brightdata";
import { PermanentProviderError, TaskFailedError } from "@/lib/providers/types";

// Responses follow Bright Data's documented shapes; nothing here is live.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vayl-bd-"));
process.env.PGLITE_DIR = dir;
for (const k of ["DATABASE_URL", "VERCEL", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "CHATGPT_SOURCE", "DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD", "BRIGHTDATA_MONTHLY_LIMIT"]) delete process.env[k];
process.env.BRIGHTDATA_API_KEY = "key";
process.env.BRIGHTDATA_SERP_ZONE = "serp1";

const opts = { locale: "en-CA", market: "Canada" };
let calls: { url: string; body: Record<string, unknown> | undefined }[] = [];
const serve = (reply: (url: string) => { json: unknown; status?: number }) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const r = reply(url);
      return new Response(typeof r.json === "string" ? r.json : JSON.stringify(r.json), { status: r.status ?? 200 });
    }),
  );

const record = {
  answer_text_markdown: "Try [Wave](https://wave.com/) or Ledgerline.",
  model: "gpt-5",
  web_search_triggered: true,
  citations: [{ url: "https://wave.com/", title: "Wave", cited: true }, { url: "https://wave.com/" }, { url: "https://more.com", cited: false }],
  answer_html: "<html>",
};
const snapshot = (rec: unknown) => (url: string) => ({ json: url.includes("/progress/") ? { status: "ready" } : [rec] });

beforeEach(() => void (calls = []));
afterEach(() => vi.unstubAllGlobals());
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("Bright Data answers", () => {
  it("sends the prompt with the market's country", async () => {
    serve(() => ({ json: { snapshot_id: "sd_1" } }));
    expect(await brightDataChatGptAdapter.submit("C++ & 50% off?", opts)).toEqual({ taskId: "sd_1", costUsd: null });
    expect(calls[0].url).toContain("/trigger?dataset_id=gd_m7aof0k82r803d5bjm&include_errors=true");
    expect(calls[0].body).toEqual({ input: [{ prompt: "C++ & 50% off?", url: "https://chatgpt.com/", country: "CA", web_search: true }] });
    await brightDataAiModeAdapter.submit("C++ & 50% off?", opts);
    const input = (calls[1].body!.input as { url: string; hl: string }[])[0];
    expect(new URL(input.url).searchParams.get("q")).toBe("C++ & 50% off?");
    expect(input.hl).toBe("en");
    await brightDataCopilotAdapter.submit("x", opts);
    expect(calls[2].body).toEqual({ input: [{ prompt: "x", url: "https://www.bing.com/copilotsearch" }] });
  });

  it("maps market names to country codes and refuses anything else", () => {
    expect(["United States", "United Kingdom", "Germany", "France", "Vancouver,British Columbia,Canada", "au"].map(countryCode)).toEqual(["US", "GB", "DE", "FR", "CA", "AU"]);
    expect(() => countryCode("North America")).toThrow(PermanentProviderError);
  });

  it("waits while the job runs, then keeps only cited pages", async () => {
    serve(() => ({ json: { status: "running" } }));
    expect(await brightDataChatGptAdapter.poll("sd_1")).toBeNull();
    serve(snapshot(record));
    const r = (await brightDataChatGptAdapter.poll("sd_1"))!;
    expect(r).toMatchObject({ model: "chatgpt-app-brightdata:gpt-5", searchPerformed: true, costUsd: 0.0015 });
    expect(r.citations).toEqual([{ url: "https://wave.com/", title: "Wave", start: null, end: 29 }]);
    expect(r.raw).not.toHaveProperty("answer_html");
  });

  it("separates failed jobs from refused requests", async () => {
    serve(snapshot({ error: "blocked", error_code: "global_rate_limit" }));
    await expect(brightDataChatGptAdapter.poll("sd_1")).rejects.toBeInstanceOf(TaskFailedError);
    serve(() => ({ json: { status: "failed", error_message: "Account is suspended" } }));
    await expect(brightDataChatGptAdapter.poll("sd_1")).rejects.toBeInstanceOf(PermanentProviderError);
    serve(() => ({ json: "Invalid credentials", status: 401 }));
    await expect(brightDataChatGptAdapter.submit("x", opts)).rejects.toBeInstanceOf(PermanentProviderError);
    serve(() => ({ json: "slow down", status: 429 }));
    await expect(brightDataChatGptAdapter.submit("x", opts)).rejects.not.toBeInstanceOf(PermanentProviderError);
  });

  it("reads an AI Overview, and tells none shown from a bad page", async () => {
    serve(() => ({
      json: {
        general: {},
        ai_overview: {
          texts: [{ type: "paragraph", snippet: "Good options:" }, { type: "list", title: "Small teams", list: [{ snippet: "Wave: . Opens in new tabFree plan" }] }],
          references: [{ href: "https://wave.com", title: "Wave" }, { href: "https://wave.com" }],
        },
      },
    }));
    const r = await brightDataAiOverviewAdapter.collect("best invoicing app", opts);
    expect(r.text).toBe("Good options:\n\nSmall teams\n- Wave: Free plan");
    expect(r.citations.map((c) => c.url)).toEqual(["https://wave.com"]);
    expect(calls[0].body).toMatchObject({ zone: "serp1", format: "raw" });
    const q = new URL(String(calls[0].body!.url)).searchParams;
    expect([q.get("gl"), q.get("hl"), q.get("brd_ai_overview"), q.get("brd_json")]).toEqual(["ca", "en", "2", "1"]);
    serve(() => ({ json: { general: {}, organic: [] } }));
    expect(await brightDataAiOverviewAdapter.collect("x", opts)).toMatchObject({ text: "", searchPerformed: false });
    serve(() => ({ json: {} }));
    await expect(brightDataAiOverviewAdapter.collect("x", opts)).rejects.toThrow("no Google results page");
  });
});

describe("a scan through Bright Data", () => {
  it("replaces a failed job, and stops at the monthly limit", { timeout: 60_000 }, async () => {
    let jobs = 0;
    serve((url) => {
      if (url.includes("/trigger")) return { json: { snapshot_id: `sd_${++jobs}` } };
      if (url.includes("/progress/sd_1")) return { json: { status: "failed", error_message: "Failed to trigger collector" } };
      return snapshot(record)(url);
    });
    const { getDb, schema: s } = await import("@/db");
    const { eq, sql } = await import("drizzle-orm");
    const { createProject } = await import("@/lib/services/projects");
    const { createRun } = await import("@/lib/scans");
    const { claim, complete } = await import("@/lib/jobs/queue");
    const { handle } = await import("@/lib/jobs/worker");
    const db = await getDb();
    await db.insert(s.workspaces).values({ id: "ws_b", name: "B", plan: { promptCap: 10, cadence: "manual", platforms: ["chatgpt"], monthlyCredits: 0, claudeAddon: false } });
    const pid = await createProject({ workspaceId: "ws_b", name: "Wave", domain: "wave.com", market: "Canada", locale: "en-CA", competitors: [{ name: "Ledgerline" }], prompts: [{ text: "best invoicing app" }], platforms: ["chatgpt"] });
    await db.update(s.projects).set({ setupState: "active" }).where(eq(s.projects.id, pid));
    const finish = async (runId: string) => {
      for (let i = 0; i < 5; i++) {
        await db.execute(sql`update jobs set run_after = now() where status = 'queued'`);
        for (const q of ["collect", "finalize_run"] as const) for (const j of await claim(q, 10)) await handle(j).then(() => complete(j.id));
      }
      return (await db.select().from(s.answers).where(eq(s.answers.runId, runId)))[0];
    };

    const first = await finish((await createRun(pid, "manual")).runId);
    expect(jobs).toBe(2);
    expect(first).toMatchObject({ status: "succeeded", model: "chatgpt-app-brightdata:gpt-5" });
    expect(first.costUsd).toBeCloseTo(0.0015);

    process.env.BRIGHTDATA_MONTHLY_LIMIT = "1";
    const second = await finish((await createRun(pid, "manual")).runId);
    delete process.env.BRIGHTDATA_MONTHLY_LIMIT;
    expect(jobs).toBe(2);
    expect(second.status).toBe("failed");
    expect(second.error).toContain("monthly Bright Data limit");
  });
});
