/**
 * Host routing of the Start app (replaces src/proxy.ts): a router `rewrite`
 * that maps the public URL to the internal route tree, on the server and in
 * the browser, so only client-safe imports here.
 * - API host: `/v1/*` → `/api/v1/*` (every path gets the `/api` prefix);
 * - app hosts (`*.vercel.app` too, F-3): `/a/<slug>/*` →
 *   `/_hosting/s.<slug>/*`; the internal `/_hosting` subtree is blocked;
 * - any other host is a custom domain: `/*` → `/_hosting/d.<host>/*`.
 * Server routes match the internal path; `request.url` keeps the public one.
 */
import type { LocationRewrite } from "@tanstack/react-router";

import { normalizeHost } from "@agentset/api/hosting/normalize-host";

import { API_HOSTNAMES, APP_HOSTNAMES } from "./constants";

/** Never rewritten, on any host (src/proxy.ts matcher exclusions + Start/Vite internals). */
const PASSTHROUGH =
  /^\/(?:api\/|_serverFn\/|_proxy\/|assets\/|icons\/|favicon\.ico$|robots\.txt$|sitemap\.xml$|manifest\.webmanifest$|openapi\.json$)/;

const isAppHost = (host: string) =>
  APP_HOSTNAMES.has(host) || host.endsWith(".vercel.app");
const isApiHost = (host: string) => API_HOSTNAMES.has(host);

export const hostRewrite = {
  input: ({ url }) => {
    if (PASSTHROUGH.test(url.pathname)) return undefined;
    const host = normalizeHost(url.host);

    if (isApiHost(host)) {
      url.pathname = `/api${url.pathname}`;
      return url;
    }
    if (isAppHost(host)) {
      const pathMode = /^\/a\/([^/]+)(\/.*)?$/.exec(url.pathname);
      if (pathMode) {
        url.pathname = `/_hosting/s.${pathMode[1]}${pathMode[2] ?? ""}`;
        return url;
      }
      if (url.pathname.startsWith("/_hosting")) {
        // the internal subtree is not reachable directly on the app host
        url.pathname = "/__blocked";
        return url;
      }
      return undefined;
    }
    url.pathname = `/_hosting/d.${host}${url.pathname === "/" ? "" : url.pathname}`;
    return url;
  },
  output: ({ url }) => {
    const internal = /^\/_hosting\/([ds])\.([^/]+)(\/.*)?$/.exec(url.pathname);
    if (!internal) return undefined;
    url.pathname =
      internal[1] === "s"
        ? `/a/${internal[2]}${internal[3] ?? ""}`
        : (internal[3] ?? "/");
    return url;
  },
} satisfies LocationRewrite;

/**
 * The internal (rewritten) pathname of a request URL. Request middleware
 * sees the raw path (`ctx.pathname`), so path rules there go through this:
 * API host `/rpc/x` is `/api/rpc/x`.
 */
export const internalPathname = (requestUrl: string) => {
  const url = new URL(requestUrl);
  return (hostRewrite.input({ url }) ?? url).pathname;
};
