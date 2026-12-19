import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { APP_HOSTNAME } from "@/lib/constants";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const headersList = await headers();
  let domain = headersList.get("host") as string;

  if (domain.endsWith(".vercel.app")) {
    // deployment URLs (previews) are app hosts in every region (F-3), as in
    // the proxy's parse()
    domain = APP_HOSTNAME;
  }

  return [
    {
      url: `https://${domain}`,
      lastModified: new Date(),
    },
  ];
}
