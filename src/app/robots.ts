import type { MetadataRoute } from "next";
import { SITE_URL } from "@/components/site/url";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: ["/", "/api/v1/openapi.json"], disallow: ["/p/", "/api/", "/admin/", "/onboarding", "/gate", "/connect/", "/invite/", "/oauth/", "/w/"] },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
