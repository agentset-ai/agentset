import type { z } from "zod/v4";
import { createORPCClient, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";

import type { ErrorCode } from "@agentset/api-contract/errors";
import type { AppRouterClient } from "@agentset/api/router/index";

import { getBaseUrl } from "./utils";

/**
 * Per call, e.g. `orpc.public.namespaces.create.mutationOptions({ context:
 * { organizationId } })`.
 */
export interface ORPCClientContext {
  /**
   * Sent as `x-organization-id`: the organization of an organization-level
   * procedure (X-2); the server checks membership. Query keys leave the
   * client context out, so a query that sends it keeps the organization in
   * its input or key too.
   */
  organizationId?: string;
}

/**
 * The dashboard's transport to `/api/rpc` (X-1): POST only, the session
 * cookie, native Dates (the RPC serializer's meta).
 */
export const rpcLink = new RPCLink<ORPCClientContext>({
  url: () => `${getBaseUrl()}/api/rpc`,
  method: "POST",
  headers: ({ context }): Record<string, string> =>
    context.organizationId
      ? { "x-organization-id": context.organizationId }
      : {},
});

export const orpcClient: AppRouterClient<ORPCClientContext> =
  createORPCClient(rpcLink);

/** TanStack Query options and keys per procedure: `orpc.public.namespaces.get.queryOptions({ input })`. */
export const orpc = createTanstackQueryUtils(orpcClient);

export type ORPCUtils = typeof orpc;

/** An error code the API sends (lowercase, legacy: `not_found`, ...). */
export type ApiErrorCode = z.infer<typeof ErrorCode>;

/**
 * Whether `error` is an oRPC error with one of `codes`. Branch on the code,
 * never on the HTTP status, which v2 clients no longer carry.
 */
export const isORPCErrorCode = <C extends ApiErrorCode>(
  error: unknown,
  ...codes: [C, ...C[]]
): error is ORPCError<C, { doc_url?: string } | undefined> =>
  error instanceof ORPCError &&
  typeof error.code === "string" &&
  (codes as string[]).includes(error.code);
