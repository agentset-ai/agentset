import type { ClientContext } from "@orpc/client";
import type { RouterClient } from "@orpc/server";

import { internalRouter } from "./internal";
import { publicRouter } from "./public";

/**
 * Every procedure: the RPC surface (`/api/rpc/<key path>`) and what G-authz
 * enumerates. The REST mount serves only the public contract's routes.
 */
export const router = {
  public: publicRouter,
  internal: internalRouter,
};

/**
 * The dashboard's client of `router`; `TContext` is the client context
 * the RPC link reads (apps/web/src/lib/orpc.ts).
 */
export type AppRouterClient<TContext extends ClientContext> = RouterClient<
  typeof router,
  TContext
>;
