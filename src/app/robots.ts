import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

// Read SITE_URL when the file is requested, not when the app is built.
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/blog", disallow: ["/admin", "/api"] },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
