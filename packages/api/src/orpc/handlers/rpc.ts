import type { AnyRouter } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import {
  RequestHeadersPlugin,
  ResponseHeadersPlugin,
} from "@orpc/server/plugins";

import type { AppSessionInfo, BaseContext } from "../context";
import { legacyErrorInterceptor, notFoundResponse } from "../legacy/errors";

export interface RpcHandlerOptions {
  /**
   * Whether the request's Host serves the dashboard (M-2). The mount knows
   * the deployment's app hosts; any other host (the API host, hosting
   * custom domains) gets the JSON 404 of an unknown route.
   */
  isAppHost: (host: string) => boolean;
  /**
   * The dashboard's base URL (`context.appBaseUrl`): Stripe return URLs
   * are built on it, and a return URL elsewhere is replaced (S-7).
   */
  appBaseUrl: () => string;
}

export interface RpcRequestOptions {
  /** The app session of the request (better-auth, app hosts). */
  getSession: () => Promise<AppSessionInfo | null>;
  prefix?: `/${string}`;
}

/** The Host the request was sent to (the URL's when the header is missing). */
const requestHost = (request: Request) =>
  request.headers.get("host") ?? new URL(request.url).host;

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

/**
 * Same-origin check of a cookie-authenticated request, as Start's
 * `createCsrfMiddleware` decides it (S-7): `Sec-Fetch-Site` when the
 * browser sends it (must be `same-origin`), else `Origin`, else `Referer`;
 * a request with none of them is rejected. The expected origin is the
 * request URL's scheme with the request's Host.
 */
export const isSameOriginRequest = (request: Request) => {
  const expected = originOf(
    `${new URL(request.url).protocol}//${requestHost(request)}`,
  );
  if (!expected) return false;

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null) return fetchSite === "same-origin";

  const origin = request.headers.get("origin");
  if (origin !== null) return originOf(origin) === expected;

  const referer = request.headers.get("referer");
  return referer !== null && originOf(referer) === expected;
};

/** Start's CSRF failure response, so both mounts answer alike. */
const forbiddenResponse = () => new Response("Forbidden", { status: 403 });

/**
 * The dashboard transport (`/api/rpc/*`, X-1, X-4): app hosts only (M-2),
 * POST only, same-origin only, session principals only, native Dates (the
 * RPC serializer's meta), errors with the legacy codes. In that order: another host
 * → JSON 404, another method → 405 + `Allow: POST`, a cross-origin
 * request → 403, an unknown procedure → JSON 404.
 */
export const createRpcHandler = (
  router: AnyRouter,
  { isAppHost, appBaseUrl }: RpcHandlerOptions,
) => {
  const handler = new RPCHandler<BaseContext>(router, {
    plugins: [new RequestHeadersPlugin(), new ResponseHeadersPlugin()],
    interceptors: [legacyErrorInterceptor],
  });

  return async (
    request: Request,
    { getSession, prefix = "/api/rpc" }: RpcRequestOptions,
  ): Promise<Response> => {
    if (!isAppHost(requestHost(request))) return notFoundResponse();
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    }
    if (!isSameOriginRequest(request)) return forbiddenResponse();

    let session: Promise<AppSessionInfo | null> | undefined;
    const context: BaseContext = {
      transport: "rpc",
      allowedAuth: ["session"],
      getSession: () => (session ??= getSession()),
      appBaseUrl: appBaseUrl(),
      requestLog: {},
    };
    const { matched, response } = await handler.handle(request, {
      prefix,
      context,
    });
    return matched ? response : notFoundResponse();
  };
};
