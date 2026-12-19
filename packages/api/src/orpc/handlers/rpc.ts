import type { AnyRouter } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import {
  RequestHeadersPlugin,
  ResponseHeadersPlugin,
} from "@orpc/server/plugins";

import type { AppSessionInfo, BaseContext } from "../context";
import { legacyErrorInterceptor, notFoundResponse } from "../legacy/errors";

export interface RpcRequestOptions {
  /** The app session of the request (better-auth, app hosts). */
  getSession: () => Promise<AppSessionInfo | null>;
  prefix?: `/${string}`;
}

/**
 * The dashboard transport: POST only, session principals only, native Dates
 * (no superjson), errors with the legacy codes. The mount (L2-11) adds the
 * app-host and Origin checks.
 */
export const createRpcHandler = (router: AnyRouter) => {
  const handler = new RPCHandler<BaseContext>(router, {
    plugins: [new RequestHeadersPlugin(), new ResponseHeadersPlugin()],
    interceptors: [legacyErrorInterceptor],
  });

  return async (
    request: Request,
    { getSession, prefix = "/api/rpc" }: RpcRequestOptions,
  ): Promise<Response> => {
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    }

    let session: Promise<AppSessionInfo | null> | undefined;
    const context: BaseContext = {
      transport: "rpc",
      allowedAuth: ["session"],
      getSession: () => (session ??= getSession()),
      requestLog: {},
    };
    const { matched, response } = await handler.handle(request, {
      prefix,
      context,
    });
    return matched ? response : notFoundResponse();
  };
};
