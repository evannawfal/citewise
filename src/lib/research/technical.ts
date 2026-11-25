import type { TechnicalCheck } from "@/db/schema";
import { fetchPage, fetchSitemapUrls, fetchText, getRobots, robotsAllows, type FetchedPage } from "./fetchpage";

// Crawlers that AI assistants use to read or retrieve pages.
export const AI_CRAWLERS = [
  { agent: "GPTBot", owner: "OpenAI (training)" },
  { agent: "OAI-SearchBot", owner: "ChatGPT search" },
  { agent: "ChatGPT-User", owner: "ChatGPT browsing" },
  { agent: "ClaudeBot", owner: "Anthropic" },
  { agent: "Claude-SearchBot", owner: "Claude search" },
  { agent: "PerplexityBot", owner: "Perplexity" },
  { agent: "Google-Extended", owner: "Gemini" },
  { agent: "Bingbot", owner: "Copilot and Bing" },
];

export type SiteAudit = { checks: TechnicalCheck[]; home: FetchedPage | null; sitemapUrls: string[] };

// What an AI crawler sees on the site: robots rules, sitemap, llms.txt,
// structured data, indexability and whether content needs JavaScript (F29).
export async function auditSite(domain: string, extraPaths: string[] = []): Promise<SiteAudit> {
  const origin = `https://${domain}`;
  const checks: TechnicalCheck[] = [];
  const robots = await getRobots(origin);

  if (robots.status >= 500) {
    checks.push({ id: "robots", label: "robots.txt", status: "unknown", detail: "robots.txt could not be fetched", url: `${origin}/robots.txt` });
  } else {
    const keyPaths = ["/", ...extraPaths.slice(0, 5)];
    const blocked: string[] = [];
    for (const c of AI_CRAWLERS) {
      const denied = keyPaths.filter((p) => !robotsAllows(robots, c.agent, p));
      if (denied.length) blocked.push(`${c.agent} (${c.owner}) from ${denied.join(", ")}`);
    }
    checks.push({
      id: "robots",
      label: "robots.txt",
      status: blocked.length ? "fix" : "fine",
      detail: blocked.length ? `Blocks ${blocked.join("; ")}` : robots.status >= 400 ? "No robots.txt; all crawlers allowed" : "AI crawlers are allowed on key pages",
      url: `${origin}/robots.txt`,
    });
  }

  const sm = await fetchSitemapUrls(origin, robots);
  checks.push({
    id: "sitemap",
    label: "Sitemap",
    status: sm.urls.length ? "fine" : "fix",
    detail: sm.urls.length ? `${sm.urls.length} pages listed in ${sm.source}` : "No sitemap found in robots.txt or at /sitemap.xml",
    url: sm.source ?? `${origin}/sitemap.xml`,
  });

  try {
    const { res, body } = await fetchText(`${origin}/llms.txt`, 8000);
    const ok = res.ok && !/<html/i.test(body.slice(0, 500)) && body.trim().length > 20;
    checks.push({ id: "llms_txt", label: "llms.txt", status: ok ? "fine" : "fix", detail: ok ? `Found (${body.length.toLocaleString()} characters)` : "Not found", url: `${origin}/llms.txt` });
  } catch {
    checks.push({ id: "llms_txt", label: "llms.txt", status: "unknown", detail: "Could not be fetched", url: `${origin}/llms.txt` });
  }

  let home: FetchedPage | null = null;
  try {
    const p = await fetchPage(origin + "/");
    if (!("blocked" in p)) home = p;
    else checks.push({ id: "home", label: "Homepage", status: "unknown", detail: p.reason, url: origin });
  } catch (e) {
    checks.push({ id: "home", label: "Homepage", status: "fix", detail: `Homepage did not load: ${(e as Error).message}`, url: origin });
  }
  if (home) {
    checks.push({ id: "http", label: "Homepage response", status: home.status < 400 ? "fine" : "fix", detail: `HTTP ${home.status} in ${home.ms} ms`, url: home.finalUrl });
    const noindex = /noindex/i.test(home.metaRobots ?? "") || /noindex/i.test(home.xRobots ?? "");
    checks.push({ id: "indexable", label: "Indexable", status: noindex ? "fix" : "fine", detail: noindex ? "Homepage carries noindex" : "No noindex directive", url: home.finalUrl });
    checks.push({
      id: "schema",
      label: "Structured data",
      status: home.schemaTypes.some((t) => /Organization|Product|SoftwareApplication|WebSite/.test(t)) ? "fine" : "fix",
      detail: home.schemaTypes.length ? `Found ${home.schemaTypes.join(", ")}` : "No JSON-LD structured data on the homepage",
      url: home.finalUrl,
    });
    checks.push({
      id: "render",
      label: "Readable without JavaScript",
      status: home.wordCount >= 150 ? "fine" : "fix",
      detail: home.wordCount >= 150 ? `${home.wordCount.toLocaleString()} words in the initial HTML` : `Only ${home.wordCount} words in the initial HTML; crawlers that do not run JavaScript see little content`,
      url: home.finalUrl,
    });
    checks.push({ id: "canonical", label: "Canonical URL", status: home.canonical ? "fine" : "fix", detail: home.canonical ? `Points to ${home.canonical}` : "No canonical link on the homepage", url: home.finalUrl });
    checks.push({ id: "speed", label: "Load time", status: home.ms < 2500 ? "fine" : "fix", detail: `First response and HTML in ${home.ms.toLocaleString()} ms`, url: home.finalUrl });
  }
  return { checks, home, sitemapUrls: sm.urls };
}

export function demoAudit(domain: string): SiteAudit {
  const o = `https://${domain}`;
  return {
    home: null,
    sitemapUrls: [`${o}/`, `${o}/pricing`, `${o}/features`, `${o}/invoicing`, `${o}/payments`, `${o}/blog/getting-paid-faster`],
    checks: [
      { id: "robots", label: "robots.txt", status: "fix", detail: "Blocks GPTBot (OpenAI (training)) from /blog", url: `${o}/robots.txt` },
      { id: "sitemap", label: "Sitemap", status: "fine", detail: "212 pages listed in /sitemap.xml", url: `${o}/sitemap.xml` },
      { id: "llms_txt", label: "llms.txt", status: "fix", detail: "Not found", url: `${o}/llms.txt` },
      { id: "schema", label: "Structured data", status: "fix", detail: "Organization found; no Product or FAQ markup on /pricing", url: `${o}/pricing` },
      { id: "render", label: "Readable without JavaScript", status: "fine", detail: "1,480 words in the initial HTML", url: o },
      { id: "canonical", label: "Canonical URL", status: "fine", detail: `Points to ${o}/`, url: o },
      { id: "speed", label: "Load time", status: "fine", detail: "First response and HTML in 640 ms", url: o },
    ],
  };
}
