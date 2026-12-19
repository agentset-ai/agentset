import { implement } from "@orpc/server";

import { contract } from "@agentset/api-contract";

import type { BaseContext } from "./context";
import { authMiddleware } from "./middleware/auth";
import { bodyGuardMiddleware } from "./middleware/body-guard";
import { namespaceMiddleware } from "./middleware/namespace";
import { preValidationMiddleware } from "./middleware/pre-validation";
import { rateLimitMiddleware } from "./middleware/rate-limit";
import { roleMiddleware } from "./middleware/role";
import { tenantMiddleware } from "./middleware/tenant";

/**
 * Implementer of the public contract. Every procedure runs, in order:
 * auth → rate limit → tenant → namespace (ACTIVE) → role → pre-validation
 * checks → body guard → input validation → handler. The middleware runs
 * before input validation, so the legacy order of errors holds.
 *
 *   export const get = pub.namespaces.get.handler(({ context }) => ...)
 *
 * Compose implemented procedures into plain objects (router/public): never
 * `pub.router(...)` with part of the contract, which routes the missing
 * procedures to a 500.
 */
export const pub = implement(contract)
  .$context<BaseContext>()
  .use(authMiddleware)
  .use(rateLimitMiddleware)
  .use(tenantMiddleware)
  .use(namespaceMiddleware)
  .use(roleMiddleware)
  .use(preValidationMiddleware)
  .use(bodyGuardMiddleware);
