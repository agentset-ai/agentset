import { getAppSession } from "@/lib/auth";
import { isAppHost } from "@/lib/session-host";
import { getBaseUrl } from "@/lib/utils";

import { normalizeHost } from "@agentset/api/hosting/normalize-host";
import { createRpcHandler } from "@agentset/api/orpc/handlers/rpc";
import { router } from "@agentset/api/router/index";

/**
 * The dashboard's oRPC endpoint (`/api/rpc/*`, X-1): the app router (public
 * and internal procedures) over the RPC handler, for the app session only
 * (a session bound to a hosting custom domain is none here). Served on the
 * hosts the proxy routes to the dashboard (lowercased, `www.` stripped,
 * `*.vercel.app` included: F-3); the API host (`/rpc/*` is rewritten to
 * `/api/rpc/*`) and custom domains get a JSON 404 (M-2). POST and
 * same-origin requests only. Billing's Stripe return URLs stay on the
 * deployment's app URL. Start mounts the same handler
 * (src/routes/api/rpc/$.ts).
 */
const handleRpc = createRpcHandler(router, {
  isAppHost: (host) => isAppHost(normalizeHost(host)),
  appBaseUrl: getBaseUrl,
});

const handler = (request: Request) =>
  handleRpc(request, { getSession: () => getAppSession(request.headers) });

// every method reaches the handler, which answers 405 + Allow itself
export {
  handler as GET,
  handler as HEAD,
  handler as POST,
  handler as PUT,
  handler as PATCH,
  handler as DELETE,
  handler as OPTIONS,
};
