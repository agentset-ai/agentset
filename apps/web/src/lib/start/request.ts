/**
 * Rules of the Start request middleware (src/start.ts). Request middleware
 * sees the public path, so every path rule here goes through
 * internalPathname(): on the API host `/rpc/x` is `/api/rpc/x`.
 */
import {
  decodePathname,
  internalPathname,
  isPassthroughPath,
} from "../host-rewrite";

/**
 * `/api` and `/api/*` as the router matches them (any case, decoded,
 * repeated slashes as one): the API routes, which answer for themselves.
 */
export const isApiPath = (pathname: string) =>
  /^\/api(?:\/|$)/i.test(decodePathname(pathname).replace(/\/{2,}/g, "/"));

const isRpcPath = (pathname: string) =>
  pathname === "/api/rpc" || pathname.startsWith("/api/rpc/");

/**
 * The internal path the CSRF rule compares, folded so it errs towards
 * checking: route matching ignores case and runs on the decoded path, so
 * the rule does too (and treats repeated slashes as one).
 */
const csrfPathname = (requestUrl: string, pathname: string) => {
  const url = new URL(requestUrl);
  url.pathname = decodePathname(pathname)
    .toLowerCase()
    .replace(/\/{2,}/g, "/");
  return internalPathname(url.href);
};

/**
 * Requests the CSRF check applies to: server functions and the
 * cookie-authenticated RPC endpoint (`/api/rpc/*` on every host). Never the
 * public API (`/api/v1/*`, API host `/v1/*`): API-key clients send no Origin.
 * `pathname` is the middleware's (normalized) request path.
 */
export const needsCsrfCheck = ({
  handlerType,
  request,
  pathname,
}: {
  handlerType: "serverFn" | "router";
  request: Request;
  pathname: string;
}) =>
  handlerType === "serverFn" || isRpcPath(csrfPathname(request.url, pathname));

/**
 * A path with a trailing slash → 308 to the same path without it, query
 * kept, as Next answers every path: API paths (M-17: `/api/*` on every
 * host, every path on the API host) and pages (`/a/<slug>/` → `/a/<slug>`;
 * the router's canonical redirect would be a 307). Server function URLs
 * are left alone.
 */
export const trailingSlashRedirect = (requestUrl: string) => {
  const { pathname, search } = new URL(requestUrl);
  if (pathname === "/" || !pathname.endsWith("/")) return undefined;
  if (pathname.startsWith("/_serverFn/")) return undefined;

  // leading slashes as one too: the location is a path on this origin
  const path = pathname.replace(/^\/{2,}/, "/").replace(/\/+$/, "") || "/";
  const location = `${path}${search}`;
  return new Response(null, {
    status: 308,
    headers: { Location: location, Refresh: `0;url=${location}` },
  });
};

/** Start's test for a page request (createStartHandler); else a JSON 406. */
const ACCEPTS_HTML = /(^|,)\s*(\*\/\*|text\/html)/;

/**
 * Start answers a page GET/HEAD whose Accept names neither `text/html` nor
 * `*\/*` with a JSON 406; Next served the page. Such a request goes on with
 * `text/html` first in its Accept: pages only, never files, server
 * functions or API paths (`/api/*`, every path on the API host), whose
 * routes answer for themselves.
 */
export const withHtmlAccept = (request: Request) => {
  if (request.method !== "GET" && request.method !== "HEAD") return request;
  const accept = request.headers.get("accept");
  if (!accept || ACCEPTS_HTML.test(accept)) return request;

  const { pathname } = new URL(request.url);
  if (isPassthroughPath(pathname)) return request;
  if (isApiPath(internalPathname(request.url))) return request;

  const headers = new Headers(request.headers);
  headers.set("accept", `text/html, ${accept}`);
  return new Request(request.url, {
    method: request.method,
    headers,
    signal: request.signal,
  });
};
