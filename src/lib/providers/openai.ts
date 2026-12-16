import OpenAI from "openai";
import type { ProviderAdapter, ProviderCitation } from "./types";
import { PermanentProviderError, VendorAccountError } from "./types";

import { tokenCost, WEB_SEARCH_CALL_USD } from "@/lib/pricing";

let client: OpenAI | undefined;

export const openaiAdapter: ProviderAdapter = {
  id: "chatgpt",
  defaultModel: () => process.env.OPENAI_ANSWER_MODEL ?? "gpt-5.6-luna",
  async collect(prompt, opts) {
    client ??= new OpenAI();
    const model = opts.model ?? this.defaultModel();
    let res: OpenAI.Responses.Response;
    try {
      // No system prompt about the brand, no history, identical settings for
      // every call (section 4.1). The search tool is required so the answer
      // comes with sources rather than from memory alone.
      res = await client.responses.create({
        model,
        input: prompt,
        tools: [{ type: "web_search", user_location: { type: "approximate", country: countryFromLocale(opts.locale) } }],
        tool_choice: "required",
        reasoning: { effort: "low" },
        store: false,
      });
    } catch (e) {
      // An empty balance arrives as a rate limit with its own code
      if (e instanceof OpenAI.AuthenticationError || e instanceof OpenAI.PermissionDeniedError || (e instanceof OpenAI.RateLimitError && e.code === "insufficient_quota")) {
        throw new VendorAccountError(e.message);
      }
      if (e instanceof OpenAI.BadRequestError) throw new PermanentProviderError(e.message);
      throw e;
    }

    let text = "";
    const citations: ProviderCitation[] = [];
    let searches = 0;
    for (const item of res.output) {
      if (item.type === "web_search_call") searches++;
      if (item.type === "message") {
        for (const part of item.content) {
          if (part.type !== "output_text") continue;
          const offset = text.length;
          text += part.text;
          for (const a of part.annotations) {
            if (a.type === "url_citation") {
              citations.push({ url: a.url, title: a.title, start: offset + a.start_index, end: offset + a.end_index });
            }
          }
        }
      }
    }
    const inTok = res.usage?.input_tokens ?? 0;
    const outTok = res.usage?.output_tokens ?? 0;
    const tokens = tokenCost(res.model, { input: inTok, cachedInput: res.usage?.input_tokens_details?.cached_tokens ?? 0, output: outTok });
    return {
      text,
      citations,
      searchPerformed: searches > 0,
      model: res.model,
      inputTokens: inTok,
      outputTokens: outTok,
      costUsd: tokens == null ? null : tokens + searches * WEB_SEARCH_CALL_USD,
      raw: res,
    };
  },
};

export function countryFromLocale(locale: string) {
  const c = locale.split("-")[1];
  return c && c.length === 2 ? c.toUpperCase() : "US";
}
