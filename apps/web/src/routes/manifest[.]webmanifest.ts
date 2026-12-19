import {
  manifestData,
  SITE_FILE_CACHE_CONTROL,
  SITE_FILE_CONTENT_TYPES,
} from "@/lib/site-files";
import { getOnlyHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/manifest.webmanifest")({
  server: {
    handlers: getOnlyHandlers(
      () =>
        new Response(JSON.stringify(manifestData), {
          headers: {
            "Content-Type": SITE_FILE_CONTENT_TYPES.manifest,
            "Cache-Control": SITE_FILE_CACHE_CONTROL,
          },
        }),
    ),
  },
});
