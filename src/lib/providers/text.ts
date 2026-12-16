import type { ProviderCitation } from "./types";

// Place each citation's number where the answer links to it, when it does.
export function placeCitations(text: string, sources: { url: string; title?: string | null }[]): ProviderCitation[] {
  return sources.map((s) => {
    const i = text.indexOf(s.url);
    if (i < 0) return { url: s.url, title: s.title ?? null };
    const close = text.indexOf(")", i);
    return { url: s.url, title: s.title ?? null, start: null, end: close > 0 ? close + 1 : i + s.url.length };
  });
}

// The apps' markdown escapes punctuation (\.) and embeds product images;
// keep the words and links.
export function cleanMarkdown(md: string): string {
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)\s*/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~$])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
