import { and, asc, eq, isNull } from "drizzle-orm";
import { toFile } from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { anthropicClient, llmAvailable, llmModelName, llmProvider, openaiClient, recordUsage } from "@/lib/llm";

// Labelling that nobody is waiting for (answers from scheduled scans, stored
// answers after a brand or competitor change, social posts) goes through the OpenAI Batch API or Anthropic Message Batches,
// which cost half and finish within 24 hours. Items are queued as they come
// in, submitted together on the next tick, and polled on later ticks. Any
// item that fails or expires falls back to a direct call, so labels always
// arrive. Set LLM_BATCH=0 to label everything directly.

type Purpose = (typeof s.llmBatchItems.$inferSelect)["purpose"];

export type BatchRequest = { customId: string; system: string; user: string; name: string; schema: z.ZodType; effort?: "low" | "medium" | "high"; maxOutputTokens?: number };

type Handler = {
  // Build the request for an item, or null when it no longer needs one
  build: (item: typeof s.llmBatchItems.$inferSelect) => Promise<BatchRequest | null>;
  apply: (item: typeof s.llmBatchItems.$inferSelect, out: unknown) => Promise<void>;
  // Label directly instead (failed, expired or unparseable)
  fallback: (item: typeof s.llmBatchItems.$inferSelect) => Promise<void>;
};

const handlers: Partial<Record<Purpose, () => Promise<Handler>>> = {
  answer_labels: async () => (await import("@/lib/analyzer")).answerLabelBatch,
  social_labels: async () => (await import("@/lib/social")).socialLabelBatch,
};

export const batchEnabled = () => process.env.LLM_BATCH !== "0" && llmAvailable();

export async function queueBatchItem(purpose: Purpose, projectId: string, refId: string, payload: Record<string, unknown> = {}) {
  const db = await getDb();
  // One waiting request is enough: it is built when the batch is submitted,
  // so it covers every change made until then
  const [waiting] = await db
    .select({ id: s.llmBatchItems.id })
    .from(s.llmBatchItems)
    .where(and(eq(s.llmBatchItems.purpose, purpose), eq(s.llmBatchItems.refId, refId), isNull(s.llmBatchItems.batchId)))
    .limit(1);
  if (waiting) return;
  await db.insert(s.llmBatchItems).values({ id: id("lbi"), purpose, projectId, refId, payload });
}

export async function hasOpenItems(purpose: Purpose, projectId: string) {
  const db = await getDb();
  const rows = await db
    .select({ id: s.llmBatchItems.id, batch: s.llmBatches.status })
    .from(s.llmBatchItems)
    .leftJoin(s.llmBatches, eq(s.llmBatches.id, s.llmBatchItems.batchId))
    .where(and(eq(s.llmBatchItems.purpose, purpose), eq(s.llmBatchItems.projectId, projectId)))
    .limit(50);
  return rows.some((r) => r.batch === null || r.batch === "submitted");
}

const MAX_ITEMS = 2000;
const EXPIRE_MS = 26 * 3_600_000;

export async function submitPending() {
  const db = await getDb();
  const provider = llmProvider();
  if (!provider) return;
  for (const purpose of Object.keys(handlers) as Purpose[]) {
    const items = await db.select().from(s.llmBatchItems).where(and(eq(s.llmBatchItems.purpose, purpose), isNull(s.llmBatchItems.batchId))).orderBy(asc(s.llmBatchItems.createdAt)).limit(MAX_ITEMS);
    if (!items.length) continue;
    const h = await handlers[purpose]!();
    const reqs: BatchRequest[] = [];
    const used: string[] = [];
    for (const it of items) {
      const r = await h.build(it).catch(() => null);
      if (r) {
        reqs.push({ ...r, customId: it.id });
        used.push(it.id);
      } else await db.delete(s.llmBatchItems).where(eq(s.llmBatchItems.id, it.id));
    }
    if (!reqs.length) continue;
    const model = llmModelName("label");
    const bid = id("lbt");
    try {
      const providerBatchId = provider === "openai" ? await submitOpenAI(model, reqs) : await submitAnthropic(model, reqs);
      await db.insert(s.llmBatches).values({ id: bid, provider, providerBatchId, purpose, model, itemCount: reqs.length });
      for (const iid of used) await db.update(s.llmBatchItems).set({ batchId: bid }).where(eq(s.llmBatchItems.id, iid));
    } catch (e) {
      // The batch API refused: label these directly now
      console.warn(`[batch] submit failed for ${purpose}, labelling directly:`, (e as Error).message);
      for (const it of items) if (used.includes(it.id)) await settle(h, it, null);
    }
  }
}

async function submitOpenAI(model: string, reqs: BatchRequest[]) {
  const client = openaiClient();
  const lines = reqs.map((r) =>
    JSON.stringify({
      custom_id: r.customId,
      method: "POST",
      url: "/v1/responses",
      body: { model, instructions: r.system, input: r.user, reasoning: { effort: r.effort ?? "low" }, max_output_tokens: r.maxOutputTokens ?? 16000, text: { format: zodTextFormat(r.schema, r.name) } },
    }),
  );
  const file = await client.files.create({ file: await toFile(Buffer.from(lines.join("\n")), "labels.jsonl"), purpose: "batch" });
  const b = await client.batches.create({ input_file_id: file.id, endpoint: "/v1/responses", completion_window: "24h" });
  return b.id;
}

async function submitAnthropic(model: string, reqs: BatchRequest[]) {
  const client = anthropicClient();
  const b = await client.messages.batches.create({
    requests: reqs.map((r) => ({
      custom_id: r.customId,
      params: {
        model,
        max_tokens: r.maxOutputTokens ?? 16000,
        system: r.system,
        messages: [{ role: "user" as const, content: r.user }],
        output_config: { effort: r.effort ?? "low", format: { type: "json_schema" as const, schema: betaZodOutputFormat(r.schema).schema as Record<string, unknown> } },
      },
    })),
  });
  return b.id;
}

type Usage = { input: number; cachedInput: number; output: number };
type Result = { customId: string; text: string | null; usage: Usage | null };

// Results when the batch has ended, null while it is still running.
async function fetchResults(b: typeof s.llmBatches.$inferSelect): Promise<Result[] | null> {
  if (b.provider === "openai") {
    const client = openaiClient();
    const r = await client.batches.retrieve(b.providerBatchId);
    if (["validating", "in_progress", "finalizing", "cancelling"].includes(r.status)) return null;
    if (!r.output_file_id) return [];
    const body = await (await client.files.content(r.output_file_id)).text();
    return body
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const j = JSON.parse(line) as { custom_id: string; response?: { status_code: number; body?: { output?: { type: string; content?: { type: string; text?: string }[] }[]; usage?: { input_tokens: number; output_tokens: number; input_tokens_details?: { cached_tokens?: number } } } } };
        const out = j.response?.status_code === 200 ? j.response.body : undefined;
        const text = out?.output?.flatMap((o) => (o.type === "message" ? (o.content ?? []) : [])).find((c) => c.type === "output_text")?.text ?? null;
        const u = out?.usage;
        return { customId: j.custom_id, text, usage: u ? { input: u.input_tokens, cachedInput: u.input_tokens_details?.cached_tokens ?? 0, output: u.output_tokens } : null };
      });
  }
  const client = anthropicClient();
  const r = await client.messages.batches.retrieve(b.providerBatchId);
  if (r.processing_status !== "ended") return null;
  const out: Result[] = [];
  for await (const x of await client.messages.batches.results(b.providerBatchId)) {
    if (x.result.type !== "succeeded") {
      out.push({ customId: x.custom_id, text: null, usage: null });
      continue;
    }
    const m = x.result.message;
    const text = m.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    out.push({ customId: x.custom_id, text, usage: { input: m.usage.input_tokens + (m.usage.cache_read_input_tokens ?? 0), cachedInput: m.usage.cache_read_input_tokens ?? 0, output: m.usage.output_tokens } });
  }
  return out;
}

async function settle(h: Handler, item: typeof s.llmBatchItems.$inferSelect, out: unknown | null) {
  const db = await getDb();
  try {
    if (out == null) await h.fallback(item);
    else await h.apply(item, out);
  } catch (e) {
    console.warn(`[batch] ${item.purpose} ${item.refId}:`, (e as Error).message);
  }
  await db.delete(s.llmBatchItems).where(eq(s.llmBatchItems.id, item.id));
}

export async function pollBatches() {
  const db = await getDb();
  const open = await db.select().from(s.llmBatches).where(eq(s.llmBatches.status, "submitted")).limit(20);
  for (const b of open) {
    const h = await handlers[b.purpose]!();
    const items = await db.select().from(s.llmBatchItems).where(eq(s.llmBatchItems.batchId, b.id));
    let results: Result[] | null;
    try {
      results = await fetchResults(b);
    } catch (e) {
      console.warn(`[batch] poll ${b.id}:`, (e as Error).message);
      results = Date.now() - b.createdAt.getTime() > EXPIRE_MS ? [] : null;
    }
    if (results === null && Date.now() - b.createdAt.getTime() <= EXPIRE_MS) continue;
    const byId = new Map((results ?? []).map((r) => [r.customId, r]));
    for (const it of items) {
      const r = byId.get(it.id);
      let parsed: unknown = null;
      if (r?.text) {
        try {
          const built = await h.build(it);
          parsed = built ? built.schema.parse(JSON.parse(r.text)) : null;
        } catch {
          parsed = null;
        }
      }
      // Batch prices are half the regular ones
      if (r?.usage) await recordUsage(`${b.purpose}_batch`, it.projectId, b.model, r.usage, null, 0.5);
      await settle(h, it, parsed);
    }
    await db.update(s.llmBatches).set({ status: results ? "done" : "failed", finishedAt: new Date(), error: results ? null : "Expired before results arrived" }).where(eq(s.llmBatches.id, b.id));
  }
}
