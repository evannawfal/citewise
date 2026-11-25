import { getDomain, getHostname } from "tldts";
import type { SourceType } from "@/db/schema";

const TRACKING = /^(utm_|mc_|hsa_|_hs)|^(gclid|fbclid|msclkid|yclid|ref|ref_src|igshid|spm|si|source)$/i;

// The URL is stored exactly as returned; this copy is only for grouping.
export function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.replace(/\/+$/, "");
    return u.toString();
  } catch {
    return raw.trim();
  }
}

export function stripTracking(raw: string) {
  try {
    const u = new URL(raw);
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return raw;
  }
}

export function domainOf(url: string): string {
  const d = getDomain(url, { allowPrivateDomains: false });
  if (d) return d.toLowerCase();
  const h = getHostname(url);
  return (h ?? url).toLowerCase().replace(/^www\./, "");
}

export function cleanDomain(input: string): string {
  const s = input.trim().toLowerCase();
  if (!s) return "";
  const withProto = /^https?:\/\//.test(s) ? s : `https://${s}`;
  return domainOf(withProto);
}

const REVIEW = ["g2.com", "capterra.com", "trustradius.com", "softwareadvice.com", "getapp.com", "trustpilot.com", "gartner.com", "producthunt.com", "sourceforge.net", "slashdot.org", "saasworthy.com", "crozdesk.com", "pcmag.com", "techradar.com", "forbes.com", "nerdwallet.com", "investopedia.com", "zapier.com"];
const COMMUNITY = ["reddit.com", "quora.com", "stackoverflow.com", "stackexchange.com", "ycombinator.com", "indiehackers.com", "discord.com", "github.com", "dev.to", "hashnode.com", "community.", "forum."];
const SOCIAL = ["youtube.com", "linkedin.com", "x.com", "twitter.com", "facebook.com", "instagram.com", "tiktok.com", "threads.net", "pinterest.com"];
const MARKETPLACE = ["apple.com", "google.com", "chromewebstore.google.com", "appsumo.com", "shopify.com", "atlassian.com", "salesforce.com", "microsoft.com", "amazon.com"];
const EDITORIAL = ["wikipedia.org", "medium.com", "substack.com", "nytimes.com", "theverge.com", "techcrunch.com", "wired.com", "businessinsider.com", "cnbc.com", "bbc.co.uk", "hubspot.com"];

export function classifySource(
  url: string,
  ctx: { ownedDomain: string; competitorDomains: Map<string, string> },
): { type: SourceType; competitorId: string | null } {
  const domain = domainOf(url);
  const host = (getHostname(url) ?? "").toLowerCase();
  if (ctx.ownedDomain && domain === ctx.ownedDomain) return { type: "owned", competitorId: null };
  const comp = ctx.competitorDomains.get(domain);
  if (comp) return { type: "competitor", competitorId: comp };
  const has = (list: string[]) => list.some((d) => (d.endsWith(".") ? host.startsWith(d) : domain === d));
  if (has(REVIEW) && !(domain === "zapier.com" && !url.includes("/blog/"))) return { type: "review", competitorId: null };
  if (has(COMMUNITY) || /^(community|forum|forums|discuss)\./.test(host)) return { type: "community", competitorId: null };
  if (has(SOCIAL)) return { type: "social", competitorId: null };
  if (/^(docs|help|support|developer|developers|learn|kb)\./.test(host) || /\/(docs|documentation|help|kb)\//.test(url)) return { type: "docs", competitorId: null };
  if (has(MARKETPLACE) && /\/(apps?|store|marketplace|extensions?)\b/.test(url)) return { type: "marketplace", competitorId: null };
  if (has(EDITORIAL) || /\/(blog|news|articles?|guides?)\//.test(url) || /(best|top|vs|alternatives|review)/.test(url.toLowerCase())) return { type: "editorial", competitorId: null };
  return { type: "other", competitorId: null };
}

export const SOURCE_LABEL: Record<SourceType, string> = {
  owned: "Your site",
  competitor: "Competitor",
  review: "Review site",
  community: "Community",
  docs: "Docs",
  editorial: "Editorial",
  social: "Social and video",
  marketplace: "Marketplace",
  other: "Other",
};
