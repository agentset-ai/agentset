import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { sitemapData } from "@/lib/site-files";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const headersList = await headers();
  return sitemapData(headersList.get("host") as string);
}
