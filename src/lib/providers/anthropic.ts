import Anthropic from "@anthropic-ai/sdk";
import type { ProviderAdapter, ProviderCitation } from "./types";
import { PermanentProviderError, VendorAccountError } from "./types";
import { countryFromLocale } from "./openai";

import { tokenCost, WEB_SEARCH_CALL_USD } from "@/lib/pricing";

let client: Anthropic | undefined;

// Claude with web search, the paid add-on platform. A server-side fallback
// is enabled for policy declines; the model that actually served the answer
// is recorded from the response.
export const anthropicAdapter: ProviderAdapter = {
  id: "claude",
  defaultModel: () => process.env.ANTHROPIC_ANSWER_MODEL ?? "claude-sonnet-5-5",
  async collect(prompt, opts) {
    client ??= new Anthropic();
    const model = opts.model ?? this.defaultModel();
    let msg: Anthropic.Beta.BetaMessage;
    try {
      const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
      // Server tools can pause a long turn; continue it until it ends.
      for (let i = 0; i < 4; i++) {
        msg = await client.beta.messages
          .stream({
            model,
            max_tokens: 16000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort: "low" },
            tools: [
              {
                type: "web_search_20260209",
                name: "web_search",
                max_uses: 5,
                user_location: { type: "approximate", country: countryFromLocale(opts.locale) },
              },
            ],
            messages,
          })
          .finalMessage();
        if (msg.stop_reason !== "pause_turn") break;
        messages.push({ role: "assistant", content: msg.content });
      }
    } catch (e) {
      // An empty balance arrives as a bad request that says so
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError || (e instanceof Anthropic.APIError && /credit balance/i.test(e.message))) {
        throw new VendorAccountError(e.message);
      }
      if (e instanceof Anthropic.BadRequestError) throw new PermanentProviderError(e.message);
      throw e;
    }
    msg = msg!;
    if (msg.stop_reason === "refusal") throw new PermanentProviderError("Claude declined to answer this prompt");

    let text = "";
    const citations: ProviderCitation[] = [];
    let searches = 0;
    for (const block of msg.content) {
      if (block.type === "server_tool_use" && block.name === "web_search") searches++;
      if (block.type === "text") {
        const start = text.length;
        text += block.text;
        for (const c of block.citations ?? []) {
          if (c.type === "web_search_result_location") {
            citations.push({ url: c.url, title: c.title, start, end: text.length });
          }
        }
      }
    }
    const inTok = msg.usage.input_tokens;
    const outTok = msg.usage.output_tokens;
    return {
      text,
      citations,
      searchPerformed: searches > 0,
      model: msg.model,
      inputTokens: inTok,
      outputTokens: outTok,
      costUsd: (() => {
        const c = tokenCost(msg.model, { input: inTok + (msg.usage.cache_read_input_tokens ?? 0), cachedInput: msg.usage.cache_read_input_tokens ?? 0, output: outTok });
        return c == null ? null : c + searches * WEB_SEARCH_CALL_USD;
      })(),
      raw: msg,
    };
  },
};
