import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { brightDataAiModeAdapter, brightDataAiOverviewAdapter, brightDataChatGptAdapter, brightDataCopilotAdapter, countryCode } from "@/lib/providers/brightdata";
import { PermanentProviderError, RetryLaterError, TaskFailedError, VendorAccountError } from "@/lib/providers/types";

// Responses follow Bright Data's documented shapes; nothing here is live.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vayl-bd-"));
process.env.PGLITE_DIR = dir;
for (const k of ["DATABASE_URL", "VERCEL", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "CHATGPT_SOURCE", "DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD", "BRIGHTDATA_MONTHLY_LIMIT"]) delete process.env[k];
process.env.BRIGHTDATA_API_KEY = "key";
process.env.BRIGHTDATA_SERP_ZONE = "serp1";

const opts = { locale: "en-CA", market: "Canada" };
let calls: { url: string; body: Record<string, unknown> | undefined }[] = [];
const serve = (reply: (url: string) => { json: unknown; status?: number; headers?: Record<string, string> }) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const r = reply(url);
      return new Response(typeof r.json === "string" ? r.json : JSON.stringify(r.json), { status: r.status ?? 200, headers: r.headers });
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

  it("turns wordless links into citation marks and joins links to one page", async () => {
    serve(snapshot({ answer_text_markdown: "Wave is free. [](https://a.com/x) Zoho too.", citations: [{ url: "https://a.com/x" }, { url: "https://b.com/p#:~:text=one" }, { url: "https://b.com/p#:~:text=two" }] }));
    const r = (await brightDataCopilotAdapter.poll("sd_1"))!;
    expect(r.text).toBe("Wave is free. Zoho too.");
    expect(r.citations.map((c) => [c.url, c.end ?? null])).toEqual([["https://a.com/x", 13], ["https://b.com/p", null]]);
  });

  it("finds the full page behind AI Mode's shortened and redirected sources", async () => {
    const pages: Record<string, string> = { g1: "https://www.forbes.com/best-crm", g2: "https://b.com/guide" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const to = pages[new URL(url).searchParams.get("url") ?? ""];
        if (to) return new Response("moved", { status: 302, headers: { location: to } });
        return new Response(JSON.stringify(url.includes("/progress/") ? { status: "ready" } : [{ answer_text_markdown: "\\[Highlight start\\] [Wave](/goto?url=g9) \\[Highlight end\\] is best.", answer_html: '<a class="x" href="/goto?url=g1" ping="y">', citations: [{ url: "https://www.forbes.com/" }, { url: "https://www.google.com/goto?url=g2" }, { url: "https://c.com/" }] }]));
      }),
    );
    const r = (await brightDataAiModeAdapter.poll("sd_1"))!;
    expect(r.text).toBe("Wave is best.");
    expect(r.citations.map((c) => c.url)).toEqual(["https://www.forbes.com/best-crm", "https://b.com/guide", "https://c.com/"]);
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
    serve((url) => ({
      json: url.includes("google.com/goto") ? "" : {
        general: {},
        ai_overview: {
          texts: [{ type: "paragraph", snippet: "With [Highlight start] Wave [Highlight end], it is free.\u2060NerdWallet +2 NerdWallet +2" }, { type: "paragraph", snippet: "It is quick (24 hours). Credibly", links: [{ link: "https://credibly.com" }], image: { image: "data:" } }, { type: "list", title: "Small teams", list: [{ snippet: "Wave: . Opens in new tabFree plan" }] }],
          references: [{ href: "https://wave.com", title: "Wave" }, { href: "https://wave.com" }, { href: "https://www.google.com/goto?url=abc", domain: "https://xero.com" }],
        },
      },
    }));
    const r = await brightDataAiOverviewAdapter.collect("best invoicing app", opts);
    expect(r.text).toBe("With Wave, it is free.\n\nIt is quick (24 hours).\n\nSmall teams\n- Wave: Free plan");
    expect(r.citations.map((c) => c.url)).toEqual(["https://wave.com", "https://xero.com"]);
    expect(JSON.stringify(r.raw)).not.toContain("data:");
    expect(calls[0].body).toMatchObject({ zone: "serp1", format: "raw" });
    const q = new URL(String(calls[0].body!.url)).searchParams;
    expect([q.get("gl"), q.get("hl"), q.get("brd_ai_overview"), q.get("brd_json")]).toEqual(["ca", "en", "2", "1"]);
    serve(() => ({ json: { general: {}, organic: [] } }));
    expect(await brightDataAiOverviewAdapter.collect("x", opts)).toMatchObject({ text: "", searchPerformed: false });
    serve(() => ({ json: {} }));
    await expect(brightDataAiOverviewAdapter.collect("x", opts)).rejects.toThrow("no Google results page");
  });

  it("reads why a search page is empty, and knows when to try it again", async () => {
    const ask = () => brightDataAiOverviewAdapter.collect("x", opts);
    const failure = async (r: { json: unknown; status?: number; headers?: Record<string, string> }) => {
      serve(() => r);
      return ask().then(() => null, (e: Error) => e);
    };
    const empty = await failure({ json: "" });
    expect(empty).toBeInstanceOf(RetryLaterError);
    expect(empty!.message).toBe("Bright Data could not read the page: it sent an empty reply");
    expect((await failure({ json: "", headers: { "x-brd-err-msg": "challenge page detected" } }))!.message).toBe("Bright Data could not read the page: challenge page detected");
    const refused = await failure({ json: "", status: 429, headers: { "x-brd-error": "This query recently failed" } });
    expect(refused).toBeInstanceOf(RetryLaterError);
    expect(refused!.message).toBe("Bright Data HTTP 429: This query recently failed");
    // Waiting does not fix a bad key
    expect(await failure({ json: "Invalid credentials", status: 401 })).toBeInstanceOf(VendorAccountError);
    expect(await failure({ json: "", headers: { "x-brd-err-msg": "Account is suspended" } })).toBeInstanceOf(VendorAccountError);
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
    const { claim, complete, fail } = await import("@/lib/jobs/queue");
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

    // A job that never finishes is replaced too
    let stuck = true;
    serve((url) => {
      if (url.includes("/trigger")) return { json: { snapshot_id: `sd_${++jobs}` } };
      if (stuck) return { json: { status: "running" } };
      return snapshot(record)(url);
    });
    const { runId } = await createRun(pid, "manual");
    await finish(runId);
    expect(jobs).toBe(3);
    await db.execute(sql`update answers set raw = jsonb_set(raw, '{pendingTask,submittedAt}', '0') where run_id = ${runId}`);
    await finish(runId);
    expect(jobs).toBe(4);
    stuck = false;
    expect((await finish(runId)).status).toBe("succeeded");

    // An AI Overview that comes back empty waits out Bright Data's 15 seconds
    // each time, and five empty replies do not lose the answer
    let empties = 0;
    serve(() => ({ json: empties++ < 5 ? "" : { general: {}, ai_overview: { texts: [{ snippet: "Try Wave." }], references: [{ href: "https://wave.com/" }] } } }));
    await db.update(s.projects).set({ platforms: ["google_ai_overview"] }).where(eq(s.projects.id, pid));
    const overview = await createRun(pid, "manual");
    for (let i = 0; i < 6; i++) {
      await db.execute(sql`update jobs set run_after = now() where status = 'queued'`);
      for (const j of await claim("collect", 10)) {
        const before = Date.now();
        await handle(j).then(() => complete(j.id), (e) => fail(j, e));
        const [after] = await db.select().from(s.jobs).where(eq(s.jobs.id, j.id));
        if (after.status === "queued") expect(after.runAfter.getTime() - before).toBeGreaterThan(15_000);
      }
    }
    await finish(overview.runId);
    const [shown] = await db.select().from(s.answers).where(eq(s.answers.runId, overview.runId));
    expect(shown).toMatchObject({ status: "succeeded", text: "Try Wave.", error: null });
    expect(empties).toBe(6);
    await db.update(s.projects).set({ platforms: ["chatgpt"] }).where(eq(s.projects.id, pid));

    const late = await createRun(pid, "manual");
    process.env.BRIGHTDATA_MONTHLY_LIMIT = "1";
    const second = await finish(late.runId);
    await expect(createRun(pid, "manual")).rejects.toThrow("0 of the 1 Bright Data answers allowed this month are left");
    delete process.env.BRIGHTDATA_MONTHLY_LIMIT;
    expect(jobs).toBe(4);
    expect(second.status).toBe("failed");
    expect(second.error).toContain("monthly Bright Data limit");
  });
});
