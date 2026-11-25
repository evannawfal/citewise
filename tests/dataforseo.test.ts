import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiOverviewAdapter, dataForSeoChatGptAdapter } from "@/lib/providers/dataforseo";
import { PermanentProviderError } from "@/lib/providers/types";

const opts = { locale: "en-US", market: "United States" };
let calls: { url: string; body: unknown }[] = [];

function respond(json: unknown, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(json), { status });
    }),
  );
}

const task = (status_code: number, result: unknown[] | null, extra: Record<string, unknown> = {}) => ({
  status_code: 20000,
  status_message: "Ok.",
  tasks: [{ id: "t-1", status_code, status_message: "x", cost: 0.0024, result, ...extra }],
});

beforeEach(() => {
  process.env.DATAFORSEO_LOGIN = "login";
  process.env.DATAFORSEO_PASSWORD = "pass";
  calls = [];
});
afterEach(() => vi.unstubAllGlobals());

describe("DataForSEO ChatGPT", () => {
  it("queues on the priority lane when urgent", async () => {
    respond(task(20100, null));
    const r = await dataForSeoChatGptAdapter.submit!("best crm for startups", { ...opts, urgent: true });
    expect(r).toEqual({ taskId: "t-1", costUsd: 0.0024 });
    const body = calls[0].body as Record<string, unknown>[];
    expect(calls[0].url).toContain("/llm_scraper/task_post");
    expect(body[0]).toMatchObject({ keyword: "best crm for startups", location_name: "United States", language_code: "en", priority: 2, force_web_search: true });
  });

  it("treats an unfinished task as pending", async () => {
    respond(task(40602, null));
    expect(await dataForSeoChatGptAdapter.poll!("t-1")).toBeNull();
  });

  it("reads markdown and de-duplicated sources", async () => {
    respond(
      task(20000, [
        {
          model: "gpt-5",
          markdown: "Try [HubSpot](https://hubspot.com/crm) or Pipedrive.",
          sources: [{ url: "https://hubspot.com/crm", title: "HubSpot" }, { url: "https://hubspot.com/crm" }, { url: "https://pipedrive.com" }],
          search_results: [{ url: "https://hubspot.com/crm" }],
        },
      ]),
    );
    const r = (await dataForSeoChatGptAdapter.poll!("t-1"))!;
    expect(r.model).toBe("chatgpt-app:gpt-5");
    expect(r.citations.map((c) => c.url)).toEqual(["https://hubspot.com/crm", "https://pipedrive.com"]);
    expect(r.citations[0].end).toBeGreaterThan(0);
    expect(r.citations[1].end).toBeUndefined();
    expect(r.searchPerformed).toBe(true);
  });

  it("does not retry bad credentials", async () => {
    respond({}, 401);
    await expect(dataForSeoChatGptAdapter.collect("x", opts)).rejects.toBeInstanceOf(PermanentProviderError);
  });
});

describe("DataForSEO AI Overviews", () => {
  it("takes the block's own markdown once and collects nested references", async () => {
    respond(
      task(20000, [
        {
          items: [
            { type: "organic", url: "https://x.com" },
            {
              type: "ai_overview",
              markdown: "Full answer text.",
              items: [{ type: "ai_overview_element", markdown: "Full answer", references: [{ url: "https://a.com", title: "A" }] }],
              references: [{ url: "https://b.com" }, { url: "https://a.com" }],
            },
          ],
        },
      ]),
    );
    const r = await aiOverviewAdapter.collect("best crm", opts);
    expect(r.text).toBe("Full answer text.");
    expect(r.citations.map((c) => c.url).sort()).toEqual(["https://a.com", "https://b.com"]);
    expect((calls[0].body as Record<string, unknown>[])[0]).toMatchObject({ load_async_ai_overview: true });
  });

  it("reports no search when Google showed no AI answer", async () => {
    respond(task(20000, [{ items: [{ type: "organic" }] }]));
    const r = await aiOverviewAdapter.collect("obscure query", opts);
    expect(r.text).toBe("");
    expect(r.searchPerformed).toBe(false);
  });
});

describe("ChatGPT markdown cleanup", () => {
  it("drops images and unescapes punctuation", async () => {
    const { cleanMarkdown } = await import("@/lib/providers/dataforseo");
    expect(cleanMarkdown("Pick **FreshBooks**\\.\n\n![logo](https://img/x.png)\n\n\n**1\\. Wave** \\- free")).toBe("Pick **FreshBooks**.\n\n**1. Wave** - free");
  });

  it("treats a pending envelope from task_get as pending", async () => {
    respond({ status_code: 40602, status_message: "Task In Queue.", tasks: null });
    expect(await dataForSeoChatGptAdapter.poll!("t-1")).toBeNull();
  });

  it("does not retry an unverified account", async () => {
    respond({ status_code: 40104, status_message: "Please verify your account", tasks: null }, 403);
    await expect(aiOverviewAdapter.collect("x", opts)).rejects.toBeInstanceOf(PermanentProviderError);
  });
});
