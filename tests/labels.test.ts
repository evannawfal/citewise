import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Which model labels answers, and when stored answers are labelled again.
// OpenAI is played by the fetch below; nothing leaves the machine.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vayl-lab-"));
for (const k of ["DATABASE_URL", "VERCEL", "ANTHROPIC_API_KEY", "LLM_PROVIDER", "LLM_BATCH", "OPENAI_LABEL_MODEL", "ANTHROPIC_LABEL_MODEL", "OPENAI_FAST_MODEL"]) delete process.env[k];
process.env.PGLITE_DIR = dir;
process.env.OPENAI_API_KEY = "test";

const TEXT = "For a small team, Semrush and Otterly are worth a look. Vayl is another option.";
const labels = (stance: string, names: string[]) => JSON.stringify({ ambiguous: [], companies: names.map((name) => ({ name, stance, reason: "model" })), otherBrands: [], claims: [] });
let direct: { model: string }[] = [];
let uploaded = "";
let batchOutput = "";

beforeAll(() => {
  const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/responses")) {
      const body = JSON.parse(String(init?.body)) as { model: string };
      direct.push(body);
      const content = [{ type: "output_text", text: labels("recommended", ["Vayl"]), annotations: [] }];
      return json({ id: "r", object: "response", model: body.model, output: [{ type: "message", id: "m", role: "assistant", status: "completed", content }], usage: { input_tokens: 1000, output_tokens: 100 } });
    }
    if (url.endsWith("/files")) {
      uploaded = await ((init?.body as FormData).get("file") as File).text();
      return json({ id: "file_in" });
    }
    if (url.endsWith("/content")) return new Response(batchOutput);
    if (url.includes("/batches")) return json({ id: "batch_1", status: init?.method?.toUpperCase() === "POST" ? "validating" : "completed", output_file_id: "file_out" });
    throw new Error(`unexpected request to ${url}`);
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("labelling answers", () => {
  it("uses its own model setting", async () => {
    const { llmModelName } = await import("@/lib/llm");
    expect(llmModelName("label")).toBe("gpt-6-luna");
    expect(llmModelName("fast")).toBe("gpt-5.4-mini");
    vi.stubEnv("OPENAI_LABEL_MODEL", "gpt-5.4-mini");
    expect(llmModelName("label")).toBe("gpt-5.4-mini");
    vi.unstubAllEnvs();
  });

  it("labels stored answers again through one batch, keeping the old labels meanwhile", { timeout: 60_000 }, async () => {
    const { getDb, schema: s } = await import("@/db");
    const { and, eq } = await import("drizzle-orm");
    const { createProject, setCompetitor, updateBrand } = await import("@/lib/services/projects");
    const { analyzeAnswer } = await import("@/lib/analyzer");
    const { pollBatches, submitPending } = await import("@/lib/batch");
    const { DEFAULT_PLAN } = await import("@/lib/plans");
    const db = await getDb();
    await db.insert(s.workspaces).values({ id: "ws_l", name: "L", plan: DEFAULT_PLAN });
    const pid = await createProject({ workspaceId: "ws_l", name: "Vayl", domain: "vayl.test", market: "Canada", locale: "en-CA", competitors: [], prompts: [{ text: "Which tools track AI answers?" }], platforms: ["chatgpt"] });
    const [pr] = await db.select().from(s.prompts).where(eq(s.prompts.projectId, pid));
    const [pv] = await db.select().from(s.promptVersions).where(eq(s.promptVersions.promptId, pr.id));
    await db.insert(s.visibilityRuns).values({ id: "run_l", projectId: pid, status: "completed", trigger: "manual", platforms: ["chatgpt"], expectedTotal: 1, promptVersionIds: [], settings: {} } as unknown as typeof s.visibilityRuns.$inferInsert);
    await db.insert(s.answers).values({ id: "ans_l", projectId: pid, runId: "run_l", promptId: pr.id, promptVersionId: pv.id, platform: "chatgpt", status: "succeeded", text: TEXT, raw: {} } as unknown as typeof s.answers.$inferInsert);
    const mention = async (name: string) => (await db.select().from(s.mentions).where(and(eq(s.mentions.answerId, "ans_l"), eq(s.mentions.companyName, name))))[0];

    await analyzeAnswer("ans_l");
    expect(direct.map((d) => d.model)).toEqual(["gpt-6-luna"]);
    expect(await mention("Vayl")).toMatchObject({ stance: "recommended", method: "model" });

    // Two new competitors and new facts: no direct call, one waiting request
    direct = [];
    await updateBrand(pid, { facts: [{ label: "Trial", value: "14 days" }] });
    await setCompetitor(pid, { name: "Semrush", status: "tracked" });
    await setCompetitor(pid, { name: "Otterly", status: "tracked" });
    expect(direct).toHaveLength(0);
    expect(await db.select().from(s.llmBatchItems)).toHaveLength(1);
    expect(await mention("Vayl")).toMatchObject({ stance: "recommended", method: "model" });
    expect(await mention("Semrush")).toMatchObject({ method: "rule" });

    await submitPending();
    const line = JSON.parse(uploaded) as { custom_id: string; body: { model: string; input: string } };
    expect(line.body.model).toBe("gpt-6-luna");
    expect(line.body.input).toMatch(/Tracked companies named in the answer: .*Semrush.*Otterly/);

    const content = [{ type: "output_text", text: labels("neutral", ["Vayl", "Semrush", "Otterly"]) }];
    batchOutput = JSON.stringify({ custom_id: line.custom_id, response: { status_code: 200, body: { output: [{ type: "message", content }], usage: { input_tokens: 1000, output_tokens: 100 } } } });
    await pollBatches();
    for (const name of ["Vayl", "Semrush", "Otterly"]) expect(await mention(name)).toMatchObject({ stance: "neutral", method: "model" });
    expect(direct).toHaveLength(0);

    // US$0.00015 for this call at the list price, half that in the batch
    const usage = await db.select().from(s.llmUsage);
    expect(usage.find((u) => u.purpose === "answer_labels")?.costUsd).toBeCloseTo(0.00015, 8);
    expect(usage.find((u) => u.purpose === "answer_labels_batch")?.costUsd).toBeCloseTo(0.000075, 8);

    // Saving again with nothing new costs nothing
    await setCompetitor(pid, { name: "Otterly", status: "tracked" });
    expect(await db.select().from(s.llmBatchItems)).toHaveLength(0);
  });
});
