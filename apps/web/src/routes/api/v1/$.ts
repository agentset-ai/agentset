import { createFileRoute } from "@tanstack/react-router";

import { createRestHandler } from "@agentset/api/orpc/handlers/rest";
import { router } from "@agentset/api/router/index";

/**
 * The oRPC REST mount of the public API: `/api/v1/*` on every host, `/v1/*`
 * on the API host. The handler sees the public URL, so it strips `/api`
 * only when the request path has it; HEAD, 405 + `Allow` (M-16), OPTIONS
 * and the JSON 404 (M-1) are its own.
 */
const handleRest = createRestHandler(router);

export const Route = createFileRoute("/api/v1/$")({
  server: {
    handlers: {
      ANY: ({ request }) => handleRest(request),
    },
  },
});
