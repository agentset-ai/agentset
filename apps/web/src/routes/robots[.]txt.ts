import {
  robotsData,
  robotsTxt,
  SITE_FILE_CACHE_CONTROL,
  SITE_FILE_CONTENT_TYPES,
} from "@/lib/site-files";
import { getOnlyHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/robots.txt")({
  server: {
    handlers: getOnlyHandlers(
      ({ request }) =>
        new Response(robotsTxt(robotsData(request.headers.get("host") ?? "")), {
          headers: {
            "Content-Type": SITE_FILE_CONTENT_TYPES.robots,
            "Cache-Control": SITE_FILE_CACHE_CONTROL,
          },
        }),
    ),
  },
});
