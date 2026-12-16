import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { tokenCost } from "@/lib/pricing";

// The analysis model used for stance labels, research, drafting and the
// chat agent. This is separate from the answer engines being measured.
// OpenAI is used when OPENAI_API_KEY is set; otherwise Claude when
// ANTHROPIC_API_KEY is set. Both the one-shot helpers here and the chat
// loop in chat/model.ts share these clients, retries and usage log.

export type LlmProvider = "openai" | "anthropic" | null;

export function llmProvider(): LlmProvider {
  if (process.env.LLM_PROVIDER === "anthropic" && process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

export const llmAvailable = () => llmProvider() !== null;

// label: sorting answers and posts, one call for each answer, so it runs on
// the cheapest model. fast: short text people read. smart: research and drafts.
export type Tier = "label" | "fast" | "smart";

export function llmModelName(tier: Tier = "smart") {
  const p = llmProvider();
  if (tier === "label" && p === "openai") return process.env.OPENAI_LABEL_MODEL ?? "gpt-6-luna";
  if (tier === "label" && p === "anthropic") return process.env.ANTHROPIC_LABEL_MODEL ?? "claude-haiku-5-5";
  if (p === "openai") return tier === "fast" ? (process.env.OPENAI_FAST_MODEL ?? "gpt-5.4-mini") : (process.env.OPENAI_SMART_MODEL ?? "gpt-5.5");
  if (p === "anthropic") return (tier === "fast" && process.env.ANTHROPIC_FAST_MODEL) || (process.env.ANTHROPIC_ANALYSIS_MODEL ?? "claude-opus-5-5");
  return "none";
}

let openai: OpenAI | undefined;
let anthropic: Anthropic | undefined;
const RETRIES = 3;
export const openaiClient = () => (openai ??= new OpenAI({ maxRetries: RETRIES, timeout: 10 * 60_000 }));
export const anthropicClient = () => (anthropic ??= new Anthropic({ maxRetries: RETRIES, timeout: 10 * 60_000 }));
const oa = openaiClient;
const an = anthropicClient;

export class LlmUnavailableError extends Error {
  constructor() {
    super("No analysis model is configured. Set OPENAI_API_KEY or ANTHROPIC_API_KEY.");
  }
}

type Meter = { projectId?: string | null };

// Record tokens and cost for every analysis-model call. Never fails the call.
export async function recordUsage(purpose: string, projectId: string | null | undefined, model: string, u: { input: number; cachedInput: number; output: number }, threadId?: string | null, costFactor = 1) {
  try {
    const { getDb, schema } = await import("@/db");
    const { id } = await import("@/lib/ids");
    const db = await getDb();
    await db.insert(schema.llmUsage).values({
      id: id("llm"),
      projectId: projectId ?? null,
      purpose,
      threadId: threadId ?? null,
      model,
      inputTokens: u.input,
      cachedInputTokens: u.cachedInput,
      outputTokens: u.output,
      costUsd: ((c) => (c == null ? null : c * costFactor))(tokenCost(model, u)),
    });
  } catch (e) {
    console.warn("[llm] usage not recorded:", (e as Error).message);
  }
}

type JsonOpts<S extends z.ZodType> = Meter & {
  name: string;
  system: string;
  user: string;
  schema: S;
  tier?: Tier;
  effort?: "low" | "medium" | "high";
  maxOutputTokens?: number;
  // Lets the usage log tell outcomes apart (for example a fast answer
  // versus one handed over to the agent)
  purposeOf?: (out: z.infer<S>) => string;
};

const meter = recordUsage;

export async function llmJson<S extends z.ZodType>(opts: JsonOpts<S>): Promise<z.infer<S>> {
  const p = llmProvider();
  if (!p) throw new LlmUnavailableError();
  const tier = opts.tier ?? "smart";
  if (p === "openai") {
    const res = await oa().responses.parse({
      model: llmModelName(tier),
      instructions: opts.system,
      input: opts.user,
      reasoning: { effort: opts.effort ?? (tier === "smart" ? "medium" : "low") },
      max_output_tokens: opts.maxOutputTokens ?? 16000,
      text: { format: zodTextFormat(opts.schema, opts.name) },
    });
    await meter(res.output_parsed != null && opts.purposeOf ? opts.purposeOf(res.output_parsed as z.infer<S>) : opts.name, opts.projectId, res.model, { input: res.usage?.input_tokens ?? 0, cachedInput: res.usage?.input_tokens_details?.cached_tokens ?? 0, output: res.usage?.output_tokens ?? 0 });
    if (res.output_parsed == null) throw new Error(`Model returned no parseable ${opts.name}`);
    return res.output_parsed as z.infer<S>;
  }
  const msg = await an().beta.messages.parse({
    model: llmModelName(tier),
    max_tokens: opts.maxOutputTokens ?? 16000,
    // Haiku, which labels, has no fallback model
    ...(tier === "label" ? {} : { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const }),
    system: opts.system,
    output_config: { effort: opts.effort ?? (tier === "smart" ? "medium" : "low"), format: betaZodOutputFormat(opts.schema) },
    messages: [{ role: "user", content: opts.user }],
  });
  await meter(msg.parsed_output != null && opts.purposeOf ? opts.purposeOf(msg.parsed_output as z.infer<S>) : opts.name, opts.projectId, msg.model, { input: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0), cachedInput: msg.usage.cache_read_input_tokens ?? 0, output: msg.usage.output_tokens });
  if (msg.stop_reason === "refusal") throw new Error(`The model declined to produce ${opts.name}`);
  if (msg.parsed_output == null) throw new Error(`Model returned no parseable ${opts.name}`);
  return msg.parsed_output as z.infer<S>;
}

export async function llmText(opts: Meter & { purpose: string; system: string; user: string; tier?: Tier; effort?: "low" | "medium" | "high"; maxOutputTokens?: number }): Promise<string> {
  const p = llmProvider();
  if (!p) throw new LlmUnavailableError();
  const tier = opts.tier ?? "smart";
  if (p === "openai") {
    const res = await oa().responses.create({
      model: llmModelName(tier),
      instructions: opts.system,
      input: opts.user,
      reasoning: { effort: opts.effort ?? "medium" },
      max_output_tokens: opts.maxOutputTokens ?? 16000,
    });
    await meter(opts.purpose, opts.projectId, res.model, { input: res.usage?.input_tokens ?? 0, cachedInput: res.usage?.input_tokens_details?.cached_tokens ?? 0, output: res.usage?.output_tokens ?? 0 });
    return res.output_text;
  }
  const stream = an().beta.messages.stream({
    model: llmModelName(tier),
    max_tokens: opts.maxOutputTokens ?? 32000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: opts.system,
    output_config: { effort: opts.effort ?? "medium" },
    messages: [{ role: "user", content: opts.user }],
  });
  const msg = await stream.finalMessage();
  await meter(opts.purpose, opts.projectId, msg.model, { input: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0), cachedInput: msg.usage.cache_read_input_tokens ?? 0, output: msg.usage.output_tokens });
  if (msg.stop_reason === "refusal") throw new Error("The model declined this request");
  return msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
}
