import type { OpenAPIHandlerOptions } from "@orpc/openapi/fetch";
import type { AnyRouter } from "@orpc/server";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import {
  RequestHeadersPlugin,
  ResponseHeadersPlugin,
} from "@orpc/server/plugins";

import type { BaseContext, RequestLog } from "../context";
import {
  flushServerEvents,
  identifyOrganization,
  logServerEvent,
} from "../../analytics";
import { wrapEnvelope } from "../legacy/envelope";
import {
  legacyErrorBody,
  legacyErrorInterceptor,
  notFoundResponse,
} from "../legacy/errors";
import { allowHeader } from "../legacy/headers";
import { legacyNormalizeSearch } from "../legacy/normalize-search";
import { legacyDecodeBody } from "../legacy/raw-body";
import { metaOf } from "../middleware/meta";
import { allowedMethods, isRestProcedure, restRoutes } from "./routes";

type HandlerInterceptor = NonNullable<
  OpenAPIHandlerOptions<BaseContext>["interceptors"]
>[number];

/**
 * Legacy request semantics before oRPC's codec runs: a flat query where the
 * last value wins, and a body that is `JSON.parse` of the raw text whatever
 * the Content-Type (oRPC would decode by Content-Type and reject first).
 */
export const legacyQueryInterceptor: HandlerInterceptor = (options) => {
  const url = new URL(options.request.url);
  url.search = legacyNormalizeSearch(url.search);
  return options.next({ ...options, request: { ...options.request, url } });
};

export const legacyBodyInterceptor: HandlerInterceptor = (options) => {
  const raw = options.context.rawRequest;
  return options.next({
    ...options,
    request: {
      ...options.request,
      body: async () => legacyDecodeBody(raw ? await raw.text() : ""),
    },
  });
};

/** REST only: the legacy success envelope (RPC returns outputs as they are). */
export const envelopeInterceptor = async ({
  next,
  procedure,
}: {
  next: () => Promise<unknown>;
  procedure: Parameters<typeof metaOf>[0];
}) => wrapEnvelope(metaOf(procedure).legacy?.envelope, await next());

/**
 * The OpenAPIHandler options of the public REST API. Each piece is needed
 * for legacy parity (the mutation test drops them one at a time).
 */
export const restHandlerOptions = (): OpenAPIHandlerOptions<BaseContext> => ({
  plugins: [new RequestHeadersPlugin(), new ResponseHeadersPlugin()],
  // internal procedures have no REST route, whatever router they sit in
  filter: ({ contract }) => isRestProcedure(contract),
  interceptors: [
    legacyErrorInterceptor,
    legacyQueryInterceptor,
    legacyBodyInterceptor,
  ],
  clientInterceptors: [envelopeInterceptor],
  customErrorResponseBodyEncoder: legacyErrorBody,
});

/**
 * PostHog `api_request` for API-key calls that succeeded, as legacy sends it:
 * `pathname` is the `/api/v1/*` path on both mounts, as Next logs it (its
 * proxy rewrites API host URLs).
 */
const trackApiRequest = (
  request: Request,
  response: Response,
  pathname: string,
  { organization, routeName, namespaceId, tenantId }: RequestLog,
) => {
  if (!organization || !routeName || response.status >= 400) return;
  identifyOrganization(organization);
  logServerEvent(
    "api_request",
    { request, pathname, routeName, response, organization },
    namespaceId ? { namespaceId, tenantId } : { tenantId },
  );
  void flushServerEvents();
};

/**
 * The REST mount of the public API (`/api/v1/*` on every host, `/v1/*` on
 * the API host):
 * - `/api` is stripped iff the pathname the handler sees starts with
 *   `/api/` (Next sees the rewritten `/api/v1/*`, Start the original
 *   `/v1/*`); never derived from the Host;
 * - HEAD runs GET and drops the body;
 * - a known path with another method: 405 + `Allow` (M-16), OPTIONS 204 +
 *   `Allow`;
 * - anything else: JSON 404 (M-1).
 */
export const createRestHandler = (
  router: AnyRouter,
  options: OpenAPIHandlerOptions<BaseContext> = restHandlerOptions(),
) => {
  const handler = new OpenAPIHandler<BaseContext>(router, options);
  const routes = restRoutes(router);

  /** `tracked` is the client's request (a HEAD runs as GET, logs HEAD). */
  const dispatch = async (
    request: Request,
    tracked: Request,
  ): Promise<Response> => {
    const { pathname } = new URL(request.url);
    const prefix = pathname.startsWith("/api/") ? "/api" : undefined;
    const context: BaseContext = {
      transport: "rest",
      allowedAuth: ["apiKey"],
      getSession: () => Promise.resolve(null),
      rawRequest: request,
      requestLog: {},
    };

    const { matched, response } = await handler.handle(request, {
      prefix,
      context,
    });
    if (matched) {
      trackApiRequest(
        tracked,
        response,
        prefix ? pathname : `/api${pathname}`,
        context.requestLog,
      );
      return response;
    }

    const methods = allowedMethods(
      routes,
      prefix ? pathname.slice(prefix.length) : pathname,
    );
    if (methods.length > 0) {
      return new Response(null, {
        status: request.method === "OPTIONS" ? 204 : 405,
        headers: { Allow: allowHeader(methods) },
      });
    }
    return notFoundResponse();
  };

  const handleRest = async (request: Request): Promise<Response> => {
    if (request.method !== "HEAD") return dispatch(request, request);

    const response = await dispatch(
      new Request(request.url, {
        method: "GET",
        headers: request.headers,
        signal: request.signal,
      }),
      request,
    );
    return new Response(null, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };

  return handleRest;
};
