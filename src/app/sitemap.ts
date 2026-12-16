import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/brand";

const PAGES = ["/", "/pricing", "/product/tracking", "/product/research", "/product/actions", "/product/integrations", "/guides/ai-visibility-pricing", "/request-access", "/privacy", "/terms"];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((p) => ({ url: `${SITE_URL}${p}` }));
}
