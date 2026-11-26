import type { RevisionFinding } from "@/db/schema";

// A prose linter run on every revision, before a person reads it. Blocking
// findings must be fixed before the page ships; advisory ones are style.
// The word lists are the habits that make a page read as machine-written.

const AI_WORDS = ["delve", "tapestry", "testament", "pivotal", "seamless", "seamlessly", "robust", "leverage", "unlock", "elevate", "empower", "game-changing", "cutting-edge", "transformative", "holistic", "navigate the", "in today's", "ever-evolving", "landscape", "realm", "embark", "boasts", "plethora", "myriad", "supercharge", "revolutionize"];
const PROCESS = /\b(as an ai|as a language model|i cannot|i can't verify|this article (will|aims)|in this (article|post|guide),? we|based on the (facts|information) (provided|given))\b/i;
const FILLER = /\b(in conclusion|it'?s (important|worth) (to note|noting)|at the end of the day|without further ado)\b/i;

export type ArticleFields = { title: string; metaDescription?: string | null; slug?: string; keywords?: string[]; bodyMarkdown: string };

export function lintArticle(a: ArticleFields): RevisionFinding[] {
  const out: RevisionFinding[] = [];
  const body = a.bodyMarkdown;
  const verify = body.match(/\[VERIFY:[^\]]*\]/g) ?? [];
  if (verify.length) out.push({ check: "claims", code: "unverified_claims", severity: "blocking", message: `${verify.length} claim${verify.length === 1 ? "" : "s"} marked for checking.`, quote: verify[0] });
  if (/^#\s/m.test(body)) out.push({ check: "structure", code: "h1_in_body", severity: "blocking", message: "The body has an H1; the title is set separately." });
  if (/^---\n/.test(body)) out.push({ check: "structure", code: "frontmatter_in_body", severity: "blocking", message: "The body starts with front matter." });
  const pm = PROCESS.exec(body);
  if (pm) out.push({ check: "voice", code: "process_talk", severity: "blocking", message: "Text talks about the writing process instead of the reader's question.", quote: pm[0] });
  if (!/^##\s/m.test(body)) out.push({ check: "structure", code: "no_sections", severity: "advisory", message: "No H2 sections; assistants quote pages with clear sections more often." });
  if (a.metaDescription != null) {
    if (a.metaDescription.length > 160) out.push({ check: "meta", code: "meta_too_long", severity: "blocking", message: `Meta description is ${a.metaDescription.length} characters (160 at most).` });
    if (a.metaDescription.length < 50) out.push({ check: "meta", code: "meta_too_short", severity: "advisory", message: "Meta description is under 50 characters." });
  }
  const first = body.split(/\n\s*\n/).find((p) => p.trim() && !p.startsWith("#")) ?? "";
  if (first.split(/\s+/).length > 90) out.push({ check: "answer_first", code: "slow_answer", severity: "advisory", message: "The first paragraph runs over 90 words; lead with a two or three sentence answer." });
  const lower = body.toLowerCase();
  const hits = AI_WORDS.filter((w) => lower.includes(w));
  if (hits.length) out.push({ check: "style", code: "ai_vocabulary", severity: "advisory", message: `Stock phrasing: ${hits.slice(0, 6).join(", ")}.` });
  const dashes = (body.match(/\u2014/g) ?? []).length;
  if (dashes > 3) out.push({ check: "style", code: "em_dashes", severity: "advisory", message: `${dashes} em dashes; use periods, commas or parentheses.` });
  const fm = FILLER.exec(body);
  if (fm) out.push({ check: "style", code: "filler", severity: "advisory", message: "Filler phrase.", quote: fm[0] });
  const long = body.split(/(?<=[.!?])\s+/).filter((x) => x.split(/\s+/).length > 38);
  if (long.length > 2) out.push({ check: "style", code: "long_sentences", severity: "advisory", message: `${long.length} sentences over 38 words.`, quote: long[0].slice(0, 160) });
  if (!/\]\(https?:\/\//.test(body) && !/\]\(\//.test(body)) out.push({ check: "sources", code: "no_links", severity: "advisory", message: "No links; cite sources and link related pages on your site." });
  const words = body.split(/\s+/).length;
  if (words < 500) out.push({ check: "depth", code: "thin", severity: "advisory", message: `${words} words; pages AI assistants cite usually go deeper.` });
  return out;
}

export const needsReview = (f: RevisionFinding[]) => f.some((x) => x.severity === "blocking");

// Structured data shipped with each article: Article, Organization,
// WebSite, and FAQPage when the page has question headings.
export function articleJsonLd(a: { title: string; description: string; url: string | null; date: string }, org: { name: string; domain: string }, body: string) {
  const site = `https://${org.domain}`;
  const orgNode = { "@type": "Organization", "@id": `${site}/#organization`, name: org.name, url: site };
  const graph: Record<string, unknown>[] = [
    orgNode,
    { "@type": "WebSite", "@id": `${site}/#website`, url: site, name: org.name, publisher: { "@id": `${site}/#organization` } },
    { "@type": "Article", headline: a.title.slice(0, 110), description: a.description, datePublished: a.date, dateModified: a.date, ...(a.url ? { mainEntityOfPage: a.url, url: a.url } : {}), author: { "@id": `${site}/#organization` }, publisher: { "@id": `${site}/#organization` } },
  ];
  const faqs: { q: string; a: string }[] = [];
  const parts = body.split(/^##\s+/m).slice(1);
  for (const p of parts) {
    const [head, ...rest] = p.split("\n");
    if (!head.trim().endsWith("?")) continue;
    const ans = rest.join("\n").split(/\n\s*\n/).find((x) => x.trim() && !x.startsWith("#"))?.replace(/[*_`>#-]/g, "").trim();
    if (ans) faqs.push({ q: head.trim(), a: ans.slice(0, 600) });
  }
  if (faqs.length >= 2) graph.push({ "@type": "FAQPage", mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) });
  return [{ "@context": "https://schema.org", "@graph": graph }];
}
