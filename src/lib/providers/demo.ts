import type { PlatformId } from "@/db/schema";
import type { ProviderAdapter, ProviderCitation, ProviderResult } from "./types";
import { DEMO_BRAND, DEMO_COMPETITORS, DEMO_PROMPTS, DEMO_SOURCES, DEMO_UNTRACKED, type DemoCompany } from "@/lib/demo/world";

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// How likely each engine is to name the sample brand, so the provider
// breakdown has a realistic spread.
const ENGINE_BIAS: Partial<Record<PlatformId, number>> = {
  chatgpt: 0.15,
  gemini: -0.1,
  perplexity: 0.05,
  google_ai_overview: -0.15,
  google_ai_mode: 0,
  copilot: -0.05,
  claude: 0.1,
};

const pick = <T,>(r: () => number, xs: T[]) => xs[Math.floor(r() * xs.length)];

// Day index lets the sample brand improve slowly over time, so the trend
// chart and run-to-run changes have something to show.
export function demoAnswer(platform: PlatformId, prompt: string, at: Date): ProviderResult {
  const day = Math.floor(at.getTime() / 86_400_000);
  const r = rng(hash(`${platform}|${prompt}|${day}`));
  const meta = DEMO_PROMPTS.find((p) => p.text.toLowerCase() === prompt.toLowerCase());
  const angle = meta?.angle ?? "freelance";
  const daysAgo = Math.max(0, Math.floor((Date.now() - at.getTime()) / 86_400_000));
  const drift = Math.max(0, 0.12 - daysAgo * 0.003);

  const brandAffinity = DEMO_BRAND.strengths.includes(angle) ? 0.62 : angle === "tax" ? 0.05 : 0.22;
  const pBrand = Math.min(0.95, Math.max(0, brandAffinity + (ENGINE_BIAS[platform] ?? 0) + drift));
  const branded = /ledgerline/i.test(prompt);
  const includeBrand = branded || r() < pBrand;

  const scored = [...DEMO_COMPETITORS, ...DEMO_UNTRACKED].map((c) => ({
    c,
    s: (c.strengths.includes(angle) ? 1 : 0.25) + r() * 0.8,
  }));
  scored.sort((a, b) => b.s - a.s);
  const list: DemoCompany[] = scored.slice(0, 3 + Math.floor(r() * 2)).map((x) => x.c);
  if (includeBrand) {
    const pos = branded ? 0 : Math.min(list.length, Math.floor(r() * (DEMO_BRAND.strengths.includes(angle) ? 2.2 : 4)));
    list.splice(pos, 0, DEMO_BRAND);
  }

  const citations: ProviderCitation[] = [];
  const cite = (url: string, title: string, start: number, end: number) => citations.push({ url: `https://${url}`, title, start, end });

  let text = branded
    ? `Here is how ${DEMO_BRAND.name} compares with the tools people usually weigh it against.\n\n`
    : `For "${prompt}", these are the options that come up most often in recent reviews and community threads.\n\n`;

  list.forEach((c, i) => {
    const isBrand = c.name === DEMO_BRAND.name;
    let blurb = c.blurb;
    // Some answers state an outdated price for the sample brand, which the
    // accuracy check should flag against the brand facts.
    if (isBrand && r() < 0.35) blurb += "; plans start at $29 per month";
    const neg = isBrand && r() < 0.12 ? ", though reviewers complain its reporting is thin for larger teams" : "";
    const line = `${i + 1}. **${c.name}**: ${blurb}${neg}.`;
    const start = text.length;
    text += line + "\n";
    const roll = r();
    if (roll < (isBrand ? 0.3 : 0.4)) cite(`${c.domain}/${pick(r, ["pricing", "features", "invoicing", "blog/getting-paid-faster"])}`, `${c.name}`, start, start + line.length);
    else if (roll < 0.7) cite(`${pick(r, DEMO_SOURCES.review)}/products/${c.name.toLowerCase()}/reviews`, `${c.name} reviews`, start, start + line.length);
    else if (roll < 0.85) cite(`${pick(r, DEMO_SOURCES.editorial)}/best-invoicing-apps-2026`, "Best invoicing apps for 2026", start, start + line.length);
    else cite(`reddit.com/r/freelance/comments/${(hash(c.name + angle) % 99999).toString(36)}/which_invoicing_app_do_you_use`, "Which invoicing app do you use? : r/freelance", start, start + line.length);
  });

  const top = list[0];
  const closing = `\nIf ${angle === "agency" ? "you bill a team's hours" : angle === "international" ? "most of your clients pay in other currencies" : "you want the least setup"}, start with **${top.name}**; it is the one most reviewers recommend for this.`;
  const cStart = text.length;
  text += closing;
  if (r() < 0.5) cite(`${pick(r, DEMO_SOURCES.editorial)}/${angle}-invoicing-guide`, `The ${angle} invoicing guide`, cStart, text.length);

  return {
    text,
    citations: r() < 0.06 ? [] : citations,
    searchPerformed: true,
    model: "demo-sample",
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    raw: { demo: true, platform, day },
  };
}

export function demoAdapter(platform: PlatformId): ProviderAdapter {
  return {
    id: platform,
    defaultModel: () => "demo-sample",
    async collect(prompt) {
      return demoAnswer(platform, prompt, new Date());
    },
  };
}
