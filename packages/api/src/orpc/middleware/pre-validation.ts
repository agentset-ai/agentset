import type { PreValidationCheck } from "@agentset/api-contract";
import { isFreePlan } from "@agentset/stripe/plans";
import { INFINITY_NUMBER } from "@agentset/utils";

import type { Organization, ScopeContext } from "../context";
import { AgentsetApiError, exceededLimitError } from "../../errors";
import { metaOf, mw } from "./meta";

/** The 429 message of a failed check, or null when it passes. */
const CHECKS: Record<
  PreValidationCheck,
  (organization: Organization) => string | null
> = {
  // pro plans are unlimited with usage-based billing
  freePagesQuota: ({ plan, totalPages, pagesLimit }) =>
    isFreePlan(plan) && totalPages >= pagesLimit
      ? exceededLimitError({ plan, limit: pagesLimit, type: "pages" })
      : null,
  // unlimited plans store INFINITY_NUMBER as the limit
  searchQuota: ({ plan, searchUsage, searchLimit }) =>
    searchLimit !== INFINITY_NUMBER && searchUsage >= searchLimit
      ? exceededLimitError({ plan, limit: searchLimit, type: "retrievals" })
      : null,
};

/**
 * Quota checks legacy runs before it reads the body
 * (`legacy.preValidation`): their 429 wins over 400 invalid JSON and 422.
 */
export const preValidationMiddleware = mw<ScopeContext>().middleware(
  async ({ context, next, procedure }) => {
    for (const check of metaOf(procedure).legacy?.preValidation ?? []) {
      const message = CHECKS[check](context.organization);
      if (message) {
        throw new AgentsetApiError({ code: "rate_limit_exceeded", message });
      }
    }
    return next();
  },
);
