import * as cheerio from "cheerio";

export const BOT_UA = `CitewiseBot/1.0 (+${process.env.APP_URL ?? "http://localhost:3000"}/bot)`;

export type FetchedPage = {
  url: string;
  finalUrl: string;
  status: number;
  ms: number;
  html: string;
  title: string | null;
  description: string | null;
  canonical: string | null;
  metaRobots: string | null;
  xRobots: string | null;
  schemaTypes: string[];
  headings: string[];
  text: string;
  wordCount: number;
  rawTextChars: number;
};

// URLs come from users and from AI answers, so only public web addresses
// are fetched: no other schemes, loopback, private ranges or metadata hosts.
export function assertPublicWebUrl(url: string) {
  const u = new URL(url);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error(`Only http and https pages can be fetched (${u.protocol})`);
  const h = u.hostname.toLowerCase();
  const local = h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.startsWith("[");
  const privateIp = /^(10\.|127\.|169\.254\.|192\.168\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^\d+$/.test(h);
  if (local || privateIp) throw new Error(`Refusing to fetch a private address (${h})`);
}

export async function fetchText(url: string, timeoutMs = 12_000) {
  assertPublicWebUrl(url);
  const t = Date.now();
  const res = await fetch(url, { headers: { "user-agent": BOT_UA, accept: "text/html,application/xhtml+xml,text/plain,*/*" }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
  const body = await res.text();
  return { res, body: body.slice(0, 3_000_000), ms: Date.now() - t };
}

// ---------------------------------------------------------------------------
// robots.txt: a small parser that answers "may this agent fetch this path"
// ---------------------------------------------------------------------------
export type Robots = { groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[]; sitemaps: string[]; raw: string; status: number };

export function parseRobots(raw: string, status: number): Robots {
  const groups: Robots["groups"] = [];
  const sitemaps: string[] = [];
  let cur: Robots["groups"][number] | null = null;
  let lastWasAgent = false;
  for (const line of raw.split(/\r?\n/)) {
    const l = line.replace(/#.*/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(l);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (key === "sitemap") sitemaps.push(val);
      else if (cur && (key === "allow" || key === "disallow")) cur.rules.push({ allow: key === "allow", path: val });
    }
  }
  return { groups, sitemaps, raw, status };
}

export function robotsAllows(robots: Robots, agent: string, path: string): boolean {
  if (robots.status >= 400) return true;
  const a = agent.toLowerCase();
  const group = robots.groups.find((g) => g.agents.some((x) => x !== "*" && a.includes(x))) ?? robots.groups.find((g) => g.agents.includes("*"));
  if (!group) return true;
  let best: { allow: boolean; len: number } | null = null;
  for (const r of group.rules) {
    if (!r.path) {
      continue;
    }
    const pattern = r.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$");
    if (new RegExp("^" + pattern).test(path)) {
      if (!best || r.path.length > best.len || (r.path.length === best.len && r.allow)) best = { allow: r.allow, len: r.path.length };
    }
  }
  return best ? best.allow : true;
}

const robotsCache = new Map<string, { at: number; robots: Robots }>();

export async function getRobots(origin: string): Promise<Robots> {
  const hit = robotsCache.get(origin);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.robots;
  let robots: Robots;
  try {
    const { res, body } = await fetchText(`${origin}/robots.txt`, 8000);
    robots = parseRobots(res.ok ? body : "", res.status);
  } catch {
    robots = parseRobots("", 599);
  }
  robotsCache.set(origin, { at: Date.now(), robots });
  return robots;
}

// Fetch a public page only when robots.txt allows our crawler (C03).
export async function fetchPage(url: string): Promise<FetchedPage | { url: string; blocked: true; reason: string }> {
  const u = new URL(url);
  const robots = await getRobots(u.origin);
  if (!robotsAllows(robots, "CitewiseBot", u.pathname + u.search)) return { url, blocked: true, reason: "robots.txt disallows CitewiseBot" };
  const { res, body, ms } = await fetchText(url);
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("html")) return { url, blocked: true, reason: `Not an HTML page (${type || "no content type"})` };
  return parseHtml(url, res.url, res.status, ms, body, res.headers.get("x-robots-tag"));
}

export function parseHtml(url: string, finalUrl: string, status: number, ms: number, html: string, xRobots: string | null): FetchedPage {
  const $ = cheerio.load(html);
  const schemaTypes = new Set<string>();
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const walk = (v: unknown) => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") {
          const o = v as Record<string, unknown>;
          const t = o["@type"];
          if (typeof t === "string") schemaTypes.add(t);
          else if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && schemaTypes.add(x));
          if (o["@graph"]) walk(o["@graph"]);
        }
      };
      walk(JSON.parse($(el).text()));
    } catch {
      /* invalid JSON-LD is reported by the schema check */
    }
  });
  const headings = $("h1, h2, h3")
    .map((_, el) => $(el).text().replace(/\s+/g, " ").trim())
    .get()
    .filter(Boolean)
    .slice(0, 60);
  $("script, style, noscript, svg, nav, footer, header").remove();
  const text = $("body").text().replace(/\s+/g, " ").trim();
  return {
    url,
    finalUrl,
    status,
    ms,
    html,
    title: $("title").first().text().trim() || null,
    description: $('meta[name="description"]').attr("content") ?? null,
    canonical: $('link[rel="canonical"]').attr("href") ?? null,
    metaRobots: $('meta[name="robots"]').attr("content") ?? null,
    xRobots,
    schemaTypes: [...schemaTypes],
    headings,
    text: text.slice(0, 60_000),
    wordCount: text ? text.split(" ").length : 0,
    rawTextChars: text.length,
  };
}

export async function fetchSitemapUrls(origin: string, robots: Robots, limit = 300): Promise<{ urls: string[]; source: string | null }> {
  const candidates = robots.sitemaps.length ? robots.sitemaps : [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`];
  for (const sm of candidates) {
    try {
      const urls = await readSitemap(sm, limit, 0);
      if (urls.length) return { urls, source: sm };
    } catch {
      /* try the next one */
    }
  }
  return { urls: [], source: null };
}

async function readSitemap(url: string, limit: number, depth: number): Promise<string[]> {
  const { res, body } = await fetchText(url, 10_000);
  if (!res.ok) return [];
  const $ = cheerio.load(body, { xml: true });
  const nested = $("sitemap > loc").map((_, el) => $(el).text().trim()).get();
  if (nested.length && depth < 2) {
    const out: string[] = [];
    for (const n of nested.slice(0, 10)) {
      out.push(...(await readSitemap(n, limit - out.length, depth + 1)));
      if (out.length >= limit) break;
    }
    return out;
  }
  return $("url > loc").map((_, el) => $(el).text().trim()).get().slice(0, limit);
}
