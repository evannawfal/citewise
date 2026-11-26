import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { llmModelName, llmProvider, LlmUnavailableError } from "@/lib/llm";
import { tokenCost } from "@/lib/pricing";

// One step of a tool-using conversation, for either analysis provider.
// History is kept provider-neutral so a thread can be rebuilt from the
// database after a restart; within a run the raw provider output is kept so
// reasoning carries across tool calls.

export type ToolCall = { id: string; name: string; input: Record<string, unknown> };
export type ToolResult = { id: string; name: string; output: string; isError: boolean };
export type Entry =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; calls: ToolCall[]; raw?: unknown }
  | { kind: "results"; results: ToolResult[] };

export type FunctionSpec = { name: string; description: string; parameters: Record<string, unknown> };

export type StepOut = { text: string; calls: ToolCall[]; raw: unknown; searches: number; codeRuns: number; model: string; costUsd: number | null };

let openai: OpenAI | undefined;
let anthropic: Anthropic | undefined;

export async function modelStep(opts: { system: string; history: Entry[]; tools: FunctionSpec[]; effort?: "low" | "medium" | "high" }): Promise<StepOut> {
  const p = llmProvider();
  if (!p) throw new LlmUnavailableError();
  return p === "openai" ? openaiStep(opts) : anthropicStep(opts);
}

async function openaiStep({ system, history, tools, effort }: Parameters<typeof modelStep>[0]): Promise<StepOut> {
  openai ??= new OpenAI();
  const input: OpenAI.Responses.ResponseInputItem[] = [];
  for (const e of history) {
    if (e.kind === "user") input.push({ role: "user", content: e.text });
    else if (e.kind === "assistant") {
      if (Array.isArray(e.raw)) input.push(...(e.raw as OpenAI.Responses.ResponseInputItem[]));
      else {
        if (e.text) input.push({ role: "assistant", content: e.text });
        for (const c of e.calls) input.push({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.input) });
      }
    } else for (const r of e.results) input.push({ type: "function_call_output", call_id: r.id, output: r.output });
  }
  const res = await openai.responses.create({
    model: llmModelName("smart"),
    instructions: system,
    input,
    tools: [
      ...tools.map((t) => ({ type: "function" as const, name: t.name, description: t.description, parameters: t.parameters, strict: false })),
      { type: "web_search" as const },
      { type: "code_interpreter" as const, container: { type: "auto" as const } },
    ],
    reasoning: { effort: effort ?? "medium" },
    // Not stored at OpenAI; reasoning is carried in encrypted form instead
    store: false,
    include: ["reasoning.encrypted_content"],
    max_output_tokens: 16000,
  });
  const calls: ToolCall[] = [];
  let searches = 0;
  let codeRuns = 0;
  for (const item of res.output) {
    if (item.type === "function_call") calls.push({ id: item.call_id, name: item.name, input: safeJson(item.arguments) });
    if (item.type === "web_search_call") searches++;
    if (item.type === "code_interpreter_call") codeRuns++;
  }
  const cost = tokenCost(res.model, { input: res.usage?.input_tokens ?? 0, cachedInput: res.usage?.input_tokens_details?.cached_tokens ?? 0, output: res.usage?.output_tokens ?? 0 });
  // Output items go back as input on the next step (minus ids the API
  // refuses when nothing is stored)
  const raw = res.output.map((o) => ({ ...o })) as unknown[];
  return { text: res.output_text ?? "", calls, raw, searches, codeRuns, model: res.model, costUsd: cost };
}

async function anthropicStep({ system, history, tools, effort }: Parameters<typeof modelStep>[0]): Promise<StepOut> {
  anthropic ??= new Anthropic();
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  for (const e of history) {
    if (e.kind === "user") messages.push({ role: "user", content: e.text });
    else if (e.kind === "assistant") {
      if (Array.isArray(e.raw)) messages.push({ role: "assistant", content: e.raw as Anthropic.Beta.BetaContentBlockParam[] });
      else {
        const content: Anthropic.Beta.BetaContentBlockParam[] = [];
        if (e.text) content.push({ type: "text", text: e.text });
        for (const c of e.calls) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.input });
        if (content.length) messages.push({ role: "assistant", content });
      }
    } else messages.push({ role: "user", content: e.results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, content: r.output, is_error: r.isError })) });
  }
  let msg: Anthropic.Beta.BetaMessage | undefined;
  const turn = [...messages];
  const blocks: Anthropic.Beta.BetaContentBlock[] = [];
  // Server tools (web search) can pause a long turn; continue until it ends
  for (let i = 0; i < 4; i++) {
    msg = await anthropic.beta.messages
      .stream({
        model: llmModelName("smart"),
        max_tokens: 32000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        output_config: { effort: effort ?? "medium" },
        tools: [
          ...tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters as Anthropic.Beta.BetaTool.InputSchema })),
          { type: "web_search_20260209" as const, name: "web_search" as const, max_uses: 5 },
        ],
        messages: turn,
      })
      .finalMessage();
    blocks.push(...msg.content);
    if (msg.stop_reason !== "pause_turn") break;
    turn.push({ role: "assistant", content: msg.content });
  }
  if (!msg) throw new Error("No response");
  if (msg.stop_reason === "refusal") throw new Error("The model declined this request.");
  const calls: ToolCall[] = [];
  let text = "";
  let searches = 0;
  for (const b of blocks) {
    if (b.type === "text") text += b.text;
    if (b.type === "tool_use") calls.push({ id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> });
    if (b.type === "server_tool_use" && b.name === "web_search") searches++;
  }
  const cost = tokenCost(msg.model, { input: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0), cachedInput: msg.usage.cache_read_input_tokens ?? 0, output: msg.usage.output_tokens });
  return { text, calls, raw: blocks, searches, codeRuns: 0, model: msg.model, costUsd: cost };
}

function safeJson(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}
