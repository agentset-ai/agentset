import { getOnlyHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

import { createOpenApiDocument } from "@agentset/api-contract/openapi";

let document: string | undefined;

/** The public API spec of this region (static: Next served it force-static). */
export const Route = createFileRoute("/openapi.json")({
  server: {
    handlers: getOnlyHandlers(() => {
      document ??= JSON.stringify(createOpenApiDocument());
      return new Response(document, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "s-maxage=31536000",
        },
      });
    }),
  },
});
