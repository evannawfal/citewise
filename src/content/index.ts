import { vaylVsSemrush } from "./compare/vayl-vs-semrush";
import { monitorEngines } from "./guides/monitor-chatgpt-gemini-perplexity-copilot";
import type { Article, Comparison, Group, Guide } from "./types";

// Every public article. Adding one here gives it a route, a place on its index
// page and a sitemap entry.
export const GUIDES: Guide[] = [monitorEngines];
export const COMPARISONS: Comparison[] = [vaylVsSemrush];
export const ARTICLES: Article[] = [...GUIDES, ...COMPARISONS];

// Guides with a page file of their own
export const STANDALONE: { href: string; h1: string; blurb: string; group: Group }[] = [
  { href: "/guides/ai-visibility-pricing", h1: "AI visibility tracking price range for small teams", blurb: "What six entry plans include, and what makes the bill go up", group: "Cost" },
];
