import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

/** Private areas are hidden from crawlers. A hint only: RLS and server checks are the real protection. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/settings", "/add-reel", "/cookbook", "/api/", "/auth/"],
      },
    ],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
