import type { Organization } from "@agentset/db/types";
import { INFINITY_NUMBER } from "@agentset/utils";

import { AgentsetApiError, exceededLimitError } from "../errors";
import { ratelimit } from "../rate-limit";

/**
 * Hosted pages are anonymous surfaces: rate limits each visitor IP per hosting
 * and route.
 */
export const limitHostingVisitor = async (
  req: Request,
  route: "hosting-chat" | "hosting-search",
  hostingId: string,
) => {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const { success } = await ratelimit(30, "1 m").limit(
    `${route}:${hostingId}:${ip}`,
  );

  if (!success) {
    throw new AgentsetApiError({
      code: "rate_limit_exceeded",
      message: "Too many requests.",
    });
  }
};

/**
 * Blocks organizations that already used up their retrieval quota.
 */
export const checkHostingSearchQuota = (
  organization: Pick<Organization, "plan" | "searchUsage" | "searchLimit">,
) => {
  if (
    INFINITY_NUMBER !== organization.searchLimit &&
    organization.searchUsage >= organization.searchLimit
  ) {
    throw new AgentsetApiError({
      code: "rate_limit_exceeded",
      message: exceededLimitError({
        plan: organization.plan,
        limit: organization.searchLimit,
        type: "retrievals",
      }),
    });
  }
};
