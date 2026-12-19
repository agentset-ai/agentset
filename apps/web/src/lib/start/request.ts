/**
 * Rules of the Start request middleware (src/start.ts). Request middleware
 * sees the public path, so every path rule here goes through
 * internalPathname(): on the API host `/rpc/x` is `/api/rpc/x`.
 */
import { internalPathname } from "../host-rewrite";

const isRpcPath = (pathname: string) =>
  pathname === "/api/rpc" || pathname.startsWith("/api/rpc/");

const decode = (pathname: string) => {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
};

/**
 * The internal path the CSRF rule compares, folded so it errs towards
 * checking: route matching ignores case and runs on the decoded path, so
 * the rule does too (and treats repeated slashes as one).
 */
const csrfPathname = (requestUrl: string, pathname: string) => {
  const url = new URL(requestUrl);
  url.pathname = decode(pathname)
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
 * M-17: an API path (`/api/*` on every host, every path on the API host)
 * with a trailing slash → 308 to the same path without it, query kept, as
 * Next answers it.
 */
export const apiTrailingSlashRedirect = (requestUrl: string) => {
  const { pathname, search } = new URL(requestUrl);
  if (pathname === "/" || !pathname.endsWith("/")) return undefined;
  if (!internalPathname(requestUrl).startsWith("/api/")) return undefined;

  const location = `${pathname.replace(/\/+$/, "") || "/"}${search}`;
  return new Response(null, {
    status: 308,
    headers: { Location: location, Refresh: `0;url=${location}` },
  });
};
