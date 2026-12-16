// US$ per 1M tokens, from OpenAI's, Anthropic's and Google's published API prices
// (December 2026). Reasoning tokens are billed as output. Unknown models get
// no cost rather than a wrong one. Override with MODEL_PRICES as JSON, e.g.
// {"gpt-5.5":{"in":5,"cachedIn":0.5,"out":30}}.

type Price = { in: number; cachedIn?: number; out: number };

const BASE: Record<string, Price> = {
  "gpt-5.5": { in: 5, cachedIn: 0.5, out: 30 },
  "gpt-5.4": { in: 2.5, cachedIn: 0.25, out: 15 },
  "gpt-5.4-mini": { in: 0.75, cachedIn: 0.075, out: 4.5 },
  "gpt-5.4-nano": { in: 0.2, cachedIn: 0.02, out: 1.25 },
  "gpt-5.6-luna": { in: 0.2, out: 1.2 },
  "gpt-6-luna": { in: 0.1, cachedIn: 0.01, out: 0.5 },
  "gpt-6.1-terra": { in: 1, cachedIn: 0.05, out: 5 },
  "gpt-6.2-sol": { in: 2, cachedIn: 0.1, out: 10 },
  "gemini-3.5-flash-lite": { in: 0.3, cachedIn: 0.03, out: 2.5 },
  "claude-opus-5-5": { in: 4, cachedIn: 0.2, out: 20 },
  "claude-sonnet-5-5": { in: 2, cachedIn: 0.1, out: 10 },
  "claude-haiku-5-5": { in: 0.1, cachedIn: 0.01, out: 0.5 },
};

export const WEB_SEARCH_CALL_USD = 0.01;
// Gemini 3 and later bill each search query
export const GEMINI_SEARCH_USD = 0.014;

function table(): Record<string, Price> {
  try {
    return { ...BASE, ...(process.env.MODEL_PRICES ? JSON.parse(process.env.MODEL_PRICES) : {}) };
  } catch {
    return BASE;
  }
}

// Model ids come back dated ("gpt-5.5-2026-04-23"); match the longest known prefix.
export function priceFor(model: string): Price | null {
  const t = table();
  const key = Object.keys(t)
    .filter((k) => model === k || model.startsWith(k + "-"))
    .sort((a, b) => b.length - a.length)[0];
  return key ? t[key] : null;
}

export function tokenCost(model: string, u: { input: number; cachedInput?: number; output: number }): number | null {
  const p = priceFor(model);
  if (!p) return null;
  const cached = u.cachedInput ?? 0;
  return ((u.input - cached) * p.in + cached * (p.cachedIn ?? p.in) + u.output * p.out) / 1e6;
}
