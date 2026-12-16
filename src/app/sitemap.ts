import type { MetadataRoute } from "next";
import { ARTICLES } from "@/content";
import { urlOf } from "@/content/paths";
import { SITE_URL } from "@/lib/brand";

const PAGES = ["/", "/pricing", "/product/tracking", "/product/research", "/product/actions", "/product/integrations", "/guides", "/guides/ai-visibility-pricing", "/compare", "/request-access", "/privacy", "/terms"];

export default function sitemap(): MetadataRoute.Sitemap {
  return [...PAGES.map((p) => ({ url: `${SITE_URL}${p}` })), ...ARTICLES.map((a) => ({ url: urlOf(a), lastModified: a.updated }))];
}
