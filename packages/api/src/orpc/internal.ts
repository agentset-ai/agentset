import type { AuthContext } from "./context";
import { AgentsetApiError } from "../errors";
import { authMiddleware } from "./middleware/auth";
import { mw } from "./middleware/meta";
import { namespaceMiddleware } from "./middleware/namespace";
import { roleMiddleware } from "./middleware/role";
import { tenantMiddleware } from "./middleware/tenant";

/**
 * Internal procedures serve signed-in dashboard users only (X-4): never an
 * API key, whichever transport mounts them (RPC already accepts sessions
 * only; this holds for any later mount too).
 */
export const sessionOnlyMiddleware = mw<AuthContext>().middleware(
  ({ context, next }) => {
    if (context.principal.kind !== "session") {
      throw new AgentsetApiError({
        code: "unauthorized",
        message: "Unauthorized",
      });
    }
    return next();
  },
);

/**
 * Builder of the internal (dashboard-only) procedures in router/internal:
 * no REST route and not in the spec (they carry no `legacy` meta), served
 * over RPC. Every procedure runs auth → session only → tenant → scope
 * (membership; `meta.scope`, default organization from
 * `x-organization-id`) → role (`meta.minRole`, default member) → input
 * validation → handler, which calls services (GR4).
 *
 *   export const remove = internal
 *     .meta({ minRole: "admin" })
 *     .input(z.object({ webhookId: z.string() }))
 *     .handler(({ input, context }) =>
 *       deleteWebhook({ id: input.webhookId, organizationId: context.organization.id }),
 *     );
 */
export const internal = mw()
  .use(authMiddleware)
  .use(sessionOnlyMiddleware)
  .use(tenantMiddleware)
  .use(namespaceMiddleware)
  .use(roleMiddleware);
