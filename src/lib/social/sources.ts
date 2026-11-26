import type { SocialPlatform } from "@/db/schema";

// One adapter per network. Each returns recent public posts matching a
// query. Networks without a usable public search API (LinkedIn, TikTok,
// Instagram, Facebook) go through a licensed data vendor at SOCIAL_DATA_URL.

export type RawPost = {
  externalId: string;
  url: string;
  author: string | null;
  authorUrl: string | null;
  community: string | null;
  title: string | null;
  text: string | null;
  publishedAt: Date | null;
  engagement: { score?: number; comments?: number; likes?: number; views?: number; shares?: number };
};

export type Creator = { platform: SocialPlatform; handle: string; name: string; url: string; followers: number | null; description: string | null };

const UA = `CitewiseBot/1.0 (+${process.env.APP_URL ?? "http://localhost:3000"})`;

export const SOCIAL_PLATFORMS: { id: SocialPlatform; label: string; requires: string | null }[] = [
  { id: "reddit", label: "Reddit", requires: null },
  { id: "hackernews", label: "Hacker News", requires: null },
  { id: "youtube", label: "YouTube", requires: "YOUTUBE_API_KEY" },
  { id: "x", label: "X", requires: "X_BEARER_TOKEN" },
  { id: "linkedin", label: "LinkedIn", requires: "SOCIAL_DATA_URL" },
  { id: "tiktok", label: "TikTok", requires: "SOCIAL_DATA_URL" },
  { id: "instagram", label: "Instagram", requires: "SOCIAL_DATA_URL" },
  { id: "facebook", label: "Facebook", requires: "SOCIAL_DATA_URL" },
];

export const socialConfigured = (p: SocialPlatform) => {
  const r = SOCIAL_PLATFORMS.find((x) => x.id === p)?.requires;
  return !r || !!process.env[r];
};

async function getJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "user-agent": UA, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  return (await res.json()) as T;
}

let redditToken: { token: string; until: number } | null = null;
async function redditAuth() {
  if (!process.env.REDDIT_CLIENT_ID || !process.env.REDDIT_CLIENT_SECRET) return null;
  if (redditToken && redditToken.until > Date.now()) return redditToken.token;
  const res = await fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`${process.env.REDDIT_CLIENT_ID}:${process.env.REDDIT_CLIENT_SECRET}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded", "user-agent": UA },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`Reddit auth answered ${res.status}`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  redditToken = { token: j.access_token, until: Date.now() + (j.expires_in - 60) * 1000 };
  return j.access_token;
}

async function reddit(query: string): Promise<RawPost[]> {
  const token = await redditAuth();
  const base = token ? "https://oauth.reddit.com" : "https://www.reddit.com";
  type Child = { data: { id: string; permalink: string; author: string; subreddit: string; title: string; selftext: string; created_utc: number; score: number; num_comments: number } };
  const j = await getJson<{ data: { children: Child[] } }>(`${base}/search.json?q=${encodeURIComponent(query)}&sort=new&t=month&limit=50&raw_json=1`, token ? { headers: { authorization: `Bearer ${token}` } } : {});
  return j.data.children.map(({ data: d }) => ({
    externalId: d.id,
    url: `https://www.reddit.com${d.permalink}`,
    author: d.author,
    authorUrl: `https://www.reddit.com/user/${d.author}`,
    community: `r/${d.subreddit}`,
    title: d.title,
    text: d.selftext?.slice(0, 4000) || null,
    publishedAt: new Date(d.created_utc * 1000),
    engagement: { score: d.score, comments: d.num_comments },
  }));
}

async function hackernews(query: string): Promise<RawPost[]> {
  type Hit = { objectID: string; title: string | null; story_title: string | null; comment_text: string | null; story_text: string | null; author: string; created_at_i: number; points: number | null; num_comments: number | null; story_id: number | null };
  const j = await getJson<{ hits: Hit[] }>(`https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(query)}&tags=(story,comment)&hitsPerPage=50`);
  return j.hits.map((h) => ({
    externalId: h.objectID,
    url: `https://news.ycombinator.com/item?id=${h.objectID}`,
    author: h.author,
    authorUrl: `https://news.ycombinator.com/user?id=${h.author}`,
    community: "Hacker News",
    title: h.title ?? h.story_title,
    text: (h.comment_text ?? h.story_text ?? "").replace(/<[^>]+>/g, " ").slice(0, 4000) || null,
    publishedAt: new Date(h.created_at_i * 1000),
    engagement: { score: h.points ?? undefined, comments: h.num_comments ?? undefined },
  }));
}

async function youtube(query: string): Promise<RawPost[]> {
  type Item = { id: { videoId: string }; snippet: { title: string; description: string; channelTitle: string; channelId: string; publishedAt: string } };
  const after = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const j = await getJson<{ items: Item[] }>(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=date&maxResults=25&publishedAfter=${after}&q=${encodeURIComponent(query)}&key=${process.env.YOUTUBE_API_KEY}`);
  return j.items.map((i) => ({
    externalId: i.id.videoId,
    url: `https://www.youtube.com/watch?v=${i.id.videoId}`,
    author: i.snippet.channelTitle,
    authorUrl: `https://www.youtube.com/channel/${i.snippet.channelId}`,
    community: "YouTube",
    title: i.snippet.title,
    text: i.snippet.description,
    publishedAt: new Date(i.snippet.publishedAt),
    engagement: {},
  }));
}

async function x(query: string): Promise<RawPost[]> {
  type Tweet = { id: string; text: string; created_at: string; author_id: string; public_metrics?: { like_count: number; reply_count: number; retweet_count: number; impression_count?: number } };
  const j = await getJson<{ data?: Tweet[]; includes?: { users?: { id: string; username: string }[] } }>(
    `https://api.x.com/2/tweets/search/recent?max_results=50&query=${encodeURIComponent(`${query} -is:retweet`)}&tweet.fields=created_at,public_metrics,author_id&expansions=author_id&user.fields=username`,
    { headers: { authorization: `Bearer ${process.env.X_BEARER_TOKEN}` } },
  );
  const users = new Map((j.includes?.users ?? []).map((u) => [u.id, u.username]));
  return (j.data ?? []).map((t) => {
    const handle = users.get(t.author_id) ?? t.author_id;
    return {
      externalId: t.id,
      url: `https://x.com/${handle}/status/${t.id}`,
      author: `@${handle}`,
      authorUrl: `https://x.com/${handle}`,
      community: "X",
      title: null,
      text: t.text,
      publishedAt: new Date(t.created_at),
      engagement: { likes: t.public_metrics?.like_count, comments: t.public_metrics?.reply_count, shares: t.public_metrics?.retweet_count, views: t.public_metrics?.impression_count },
    };
  });
}

// A licensed data vendor (or your own collector): POST {platform, query}
// returns {posts: RawPost-like objects}.
async function vendor(platform: SocialPlatform, query: string): Promise<RawPost[]> {
  const res = await fetch(process.env.SOCIAL_DATA_URL!, {
    method: "POST",
    headers: { "content-type": "application/json", ...(process.env.SOCIAL_DATA_TOKEN ? { authorization: `Bearer ${process.env.SOCIAL_DATA_TOKEN}` } : {}) },
    body: JSON.stringify({ platform, query }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Social data vendor answered ${res.status}`);
  const j = (await res.json()) as { posts?: (Omit<RawPost, "publishedAt"> & { publishedAt?: string | null })[] };
  return (j.posts ?? []).map((p) => ({ ...p, publishedAt: p.publishedAt ? new Date(p.publishedAt) : null, engagement: p.engagement ?? {} }));
}

export async function searchPlatform(platform: SocialPlatform, query: string): Promise<RawPost[]> {
  if (!socialConfigured(platform)) throw new Error(`${platform} needs ${SOCIAL_PLATFORMS.find((p) => p.id === platform)?.requires}`);
  switch (platform) {
    case "reddit":
      return reddit(query);
    case "hackernews":
      return hackernews(query);
    case "youtube":
      return youtube(query);
    case "x":
      return x(query);
    default:
      return vendor(platform, query);
  }
}

export async function searchCreators(query: string, platform: SocialPlatform = "youtube"): Promise<Creator[]> {
  if (platform === "youtube") {
    if (!process.env.YOUTUBE_API_KEY) throw new Error("Creator search on YouTube needs YOUTUBE_API_KEY");
    type Item = { id: { channelId: string }; snippet: { title: string; description: string; customUrl?: string } };
    const j = await getJson<{ items: Item[] }>(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&maxResults=20&q=${encodeURIComponent(query)}&key=${process.env.YOUTUBE_API_KEY}`);
    const ids = j.items.map((i) => i.id.channelId).join(",");
    const stats = ids ? await getJson<{ items: { id: string; statistics: { subscriberCount?: string } }[] }>(`https://www.googleapis.com/youtube/v3/channels?part=statistics&id=${ids}&key=${process.env.YOUTUBE_API_KEY}`) : { items: [] };
    const subs = new Map(stats.items.map((x) => [x.id, Number(x.statistics.subscriberCount ?? 0)]));
    return j.items.map((i) => ({ platform: "youtube", handle: i.id.channelId, name: i.snippet.title, url: `https://www.youtube.com/channel/${i.id.channelId}`, followers: subs.get(i.id.channelId) ?? null, description: i.snippet.description }));
  }
  if (!process.env.SOCIAL_DATA_URL) throw new Error(`Creator search on ${platform} needs SOCIAL_DATA_URL`);
  const res = await fetch(process.env.SOCIAL_DATA_URL, { method: "POST", headers: { "content-type": "application/json", ...(process.env.SOCIAL_DATA_TOKEN ? { authorization: `Bearer ${process.env.SOCIAL_DATA_TOKEN}` } : {}) }, body: JSON.stringify({ platform, query, kind: "creators" }) });
  if (!res.ok) throw new Error(`Social data vendor answered ${res.status}`);
  return ((await res.json()) as { creators?: Creator[] }).creators ?? [];
}
