import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { robotsData } from "@/lib/site-files";

export default async function robots(): Promise<MetadataRoute.Robots> {
  const headersList = await headers();
  return robotsData(headersList.get("host") as string);
}
