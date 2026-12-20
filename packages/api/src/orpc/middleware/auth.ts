import { tryCatch } from "@agentset/utils";

import type { BaseContext, Principal } from "../context";
import { getApiKeyInfo } from "../../api-key";
import { getApiKeyRegionError } from "../../api-key-region";
import { AgentsetApiError } from "../../errors";
import { metaOf, mw } from "./meta";

/**
 * The legacy order for API keys: header shape (400) → key present (401) →
 * key region (401) → key lookup (401). A session counts only on transports
 * that accept one (RPC); REST stays API-key only.
 */
export async function authenticate(context: BaseContext): Promise<Principal> {
  const { allowedAuth, reqHeaders } = context;

  if (allowedAuth.includes("apiKey")) {
    const authorization = reqHeaders?.get("Authorization");
    let apiKey: string | undefined;
    if (authorization) {
      if (!authorization.includes("Bearer ")) {
        throw new AgentsetApiError({
          code: "bad_request",
          message:
            "Misconfigured authorization header. Did you forget to add 'Bearer '?",
        });
      }
      apiKey = authorization.replace("Bearer ", "");
    }

    if (apiKey) {
      const regionError = getApiKeyRegionError(apiKey);
      if (regionError) {
        throw new AgentsetApiError({
          code: "unauthorized",
          message: regionError,
        });
      }

      // lookup failures count as an invalid key, as in legacy
      const info = await tryCatch(getApiKeyInfo(apiKey));
      if (!info.data) {
        throw new AgentsetApiError({
          code: "unauthorized",
          message: "Unauthorized: Invalid API key.",
        });
      }
      return {
        kind: "apiKey",
        apiKey,
        scope: info.data.scope,
        organization: {
          id: info.data.organizationId,
          ...info.data.organization,
        },
      };
    }
  }

  if (allowedAuth.includes("session")) {
    const session = await context.getSession();
    if (session) {
      return {
        kind: "session",
        user: session.user,
        sessionId: session.session.id,
      };
    }
  }

  throw new AgentsetApiError({
    code: "unauthorized",
    message:
      context.transport === "rest"
        ? "Unauthorized: Invalid API key."
        : "Unauthorized",
  });
}

export const authMiddleware = mw().middleware(
  async ({ context, next, procedure }) => {
    context.requestLog.routeName = metaOf(procedure).legacy?.routeName;
    const principal = await authenticate(context);
    if (principal.kind === "apiKey") {
      context.requestLog.organization = principal.organization;
    }
    return next({ context: { principal } });
  },
);
