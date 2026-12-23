/**
 * Host routing of the Start app: a router `rewrite`
 * that maps the public URL to the internal route tree, on the server and in
 * the browser, so only client-safe imports here.
 * - API host: `/v1/*` → `/api/v1/*` (every path gets the `/api` prefix);
 * - app hosts (`*.vercel.app` too, F-3): `/a/<slug>/*` →
 *   `/_hosting/s.<slug>/*`; the internal `/_hosting` subtree is blocked
 *   (a direct 404, in any case or percent-encoding);
 * - any other host is a custom domain: `/*` → `/_hosting/d.<host>/*`.
 * Server routes match the internal path; `request.url` keeps the public one.
 */
import type { LocationRewrite } from "@tanstack/react-router";

import { normalizeHost } from "@agentset/api/hosting/normalize-host";

import { API_HOSTNAMES, APP_HOSTNAMES } from "./constants";

/**
 * Never rewritten, on any host (static files, API, Start/Vite internals).
 * `_next/`: the deleted Next app's build assets, which tabs and cached HTML
 * from before the switch still request (routes/[_]next/$.ts). Kept for those
 * stale clients; both can go once that traffic is gone.
 */
const PASSTHROUGH =
  /^\/(?:api\/|_serverFn\/|_next\/|_proxy\/|assets\/|icons\/|favicon\.ico$|robots\.txt$|sitemap\.xml$|manifest\.webmanifest$|openapi\.json$)/;

/** Paths served as they are on every host (H1, `/api/*`, server functions). */
export const isPassthroughPath = (pathname: string) =>
  PASSTHROUGH.test(pathname);

/** Percent-decoded pathname, or the pathname itself when malformed. */
export const decodePathname = (pathname: string) => {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
};

/**
 * The internal hosting subtree (`/_hosting*`). Route matching ignores case
 * and runs on the decoded path: so does this.
 */
export const isHostingSubtree = (pathname: string) =>
  /^\/_hosting/i.test(decodePathname(pathname));

/**
 * Prefix of blocked paths, nested under it; its route answers 404 to all
 * of them (routes/[__blocked]/$.tsx), ahead of the dashboard's `$slug/*`.
 */
const BLOCKED = "/__blocked";

const isAppHost = (host: string) =>
  APP_HOSTNAMES.has(host) || host.endsWith(".vercel.app");
const isApiHost = (host: string) => API_HOSTNAMES.has(host);

/**
 * Which app a request host gets: an app host (`*.vercel.app` too), the API
 * host, or a hosting's custom domain. Takes the raw `Host` header.
 */
export const hostKind = (rawHost: string): "app" | "api" | "custom" => {
  const host = normalizeHost(rawHost);
  if (isApiHost(host)) return "api";
  return isAppHost(host) ? "app" : "custom";
};

export const hostRewrite = {
  input: ({ url }) => {
    if (isPassthroughPath(url.pathname)) return undefined;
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
      if (isHostingSubtree(url.pathname)) {
        // the internal subtree is not reachable directly on the app host;
        // output() maps it back, so the router's canonical check does not
        // redirect to the internal path first
        url.pathname = `${BLOCKED}${url.pathname}`;
        return url;
      }
      return undefined;
    }
    url.pathname = `/_hosting/d.${host}${url.pathname === "/" ? "" : url.pathname}`;
    return url;
  },
  output: ({ url }) => {
    const blocked = url.pathname.slice(BLOCKED.length);
    if (url.pathname.startsWith(`${BLOCKED}/`) && isHostingSubtree(blocked)) {
      url.pathname = blocked;
      return url;
    }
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
