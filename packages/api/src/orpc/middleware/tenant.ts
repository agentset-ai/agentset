import { getTenantFromRequest } from "../../tenant";
import { mw } from "./meta";

/**
 * `x-tenant-id` for every principal: invalid → 400 "Invalid tenant ID.",
 * missing → no tenant filter. The dashboard doesn't send it (X-3).
 */
export const tenantMiddleware = mw().middleware(async ({ context, next }) => {
  const tenantId = getTenantFromRequest({
    headers: context.reqHeaders ?? new Headers(),
  });
  context.requestLog.tenantId = tenantId;
  return next({ context: { tenantId } });
});
