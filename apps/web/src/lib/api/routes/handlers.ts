import type { Session } from "@/lib/auth-types";

import type { Namespace } from "@agentset/db/types";
import { AgentsetApiError } from "@agentset/api/errors";
import { logRequestError } from "@agentset/api/log";
import { ratelimit } from "@agentset/api/rate-limit";
import { getTenantFromRequest } from "@agentset/api/tenant";

import type { GetAppSession } from "../session";
import { handleAndReturnErrorResponse } from "../response";
import { authenticateRequestSession } from "../session";
import { getSearchParams } from "../utils";

/** What a framework passes a route handler besides the request (Next: params). */
interface RouteContext {
  params?: Promise<Record<string, string> | undefined>;
}

interface RouteParams {
  req: Request;
  params: Record<string, string>;
  searchParams: Record<string, string>;
}

/**
 * A raw route for the app session (`?namespaceId=` of a namespace of one of
 * its organizations unless `requireNamespace` is false): 600 requests a
 * minute per user, errors in the API's error envelope.
 */
export const withAuthApiHandler = (
  handler: (
    params: RouteParams & {
      session: Session;
      namespace: Namespace;
      tenantId?: string;
    },
  ) => Promise<Response>,
  {
    getAppSession,
    requireNamespace = true,
  }: { getAppSession: GetAppSession; requireNamespace?: boolean },
) => {
  return async (req: Request, { params }: RouteContext = {}) => {
    const routeParams = await params;
    const searchParams = getSearchParams(req);

    const namespaceId = searchParams.namespaceId;
    let userId: string | undefined = undefined;
    let headers = {};

    try {
      if (requireNamespace && !namespaceId) {
        throw new AgentsetApiError({
          code: "bad_request",
          message: "Namespace ID is required",
        });
      }

      const tenantId = getTenantFromRequest(req);
      const { namespace, session } = await authenticateRequestSession(
        req,
        namespaceId,
        getAppSession,
      );

      userId = session.user.id;
      const rateLimit = 600;
      const { success, limit, reset, remaining } = await ratelimit(
        rateLimit,
        "1 m",
      ).limit(`user:${session.user.id}`);

      headers = {
        "Retry-After": reset.toString(),
        "X-RateLimit-Limit": limit.toString(),
        "X-RateLimit-Remaining": remaining.toString(),
        "X-RateLimit-Reset": reset.toString(),
      };

      if (!success) {
        throw new AgentsetApiError({
          code: "rate_limit_exceeded",
          message: "Too many requests.",
        });
      }

      return await handler({
        req,
        params: routeParams ?? {},
        searchParams,
        namespace,
        session,
        tenantId,
      });
    } catch (error) {
      logRequestError("Session API request failed", error, {
        namespaceId,
        userId,
      });
      return handleAndReturnErrorResponse(error, headers);
    }
  };
};

/** A raw route anyone may call (the handler checks access): errors in the API's error envelope. */
export const withPublicApiHandler = (
  handler: (params: RouteParams) => Promise<Response>,
) => {
  return async (req: Request, { params }: RouteContext = {}) => {
    const routeParams = await params;
    const searchParams = getSearchParams(req);

    const headers = {};

    try {
      return await handler({
        req,
        params: routeParams ?? {},
        searchParams,
      });
    } catch (error) {
      logRequestError("Public API request failed", error);
      return handleAndReturnErrorResponse(error, headers);
    }
  };
};
