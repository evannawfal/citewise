import type { MetadataRoute } from "next";
import { SITE_URL } from "@/components/site/url";

const PAGES = ["/", "/pricing", "/product/tracking", "/product/research", "/product/actions", "/product/integrations", "/request-access", "/privacy", "/terms"];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((p) => ({ url: `${SITE_URL}${p}` }));
}
