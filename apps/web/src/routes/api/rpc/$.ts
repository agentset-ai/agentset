import { isAppHost } from "@/lib/session-host";
import { getAppSession } from "@/lib/start/auth";
import { createFileRoute } from "@tanstack/react-router";

import { normalizeHost } from "@agentset/api/hosting/normalize-host";
import { createRpcHandler } from "@agentset/api/orpc/handlers/rpc";
import { router } from "@agentset/api/router/index";

/**
 * The dashboard's oRPC endpoint (`/api/rpc/*`, X-1), as on Next: the app
 * session only; app hosts only (the API host and custom domains get a JSON
 * 404, M-2); POST only (405 + `Allow: POST`); same-origin only (also
 * checked by the CSRF request middleware, src/start.ts).
 */
const handleRpc = createRpcHandler(router, {
  isAppHost: (host) => isAppHost(normalizeHost(host)),
});

export const Route = createFileRoute("/api/rpc/$")({
  server: {
    handlers: {
      ANY: ({ request }) =>
        handleRpc(request, {
          getSession: () => getAppSession(request.headers),
        }),
    },
  },
});
