import type { MetadataRoute } from "next";
import { listPublished } from "@/lib/publishing/service";
import { siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const posts = await listPublished();
  return [
    { url: `${siteUrl()}/blog`, changeFrequency: "weekly" },
    ...posts.map((p) => ({ url: `${siteUrl()}/blog/${p.slug}`, lastModified: p.publishedAt ?? undefined })),
  ];
}
