import {
  SITE_FILE_CACHE_CONTROL,
  SITE_FILE_CONTENT_TYPES,
  sitemapData,
  sitemapXml,
} from "@/lib/site-files";
import { getOnlyHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: getOnlyHandlers(
      ({ request }) =>
        new Response(
          sitemapXml(sitemapData(request.headers.get("host") ?? "")),
          {
            headers: {
              "Content-Type": SITE_FILE_CONTENT_TYPES.sitemap,
              "Cache-Control": SITE_FILE_CACHE_CONTROL,
            },
          },
        ),
    ),
  },
});
