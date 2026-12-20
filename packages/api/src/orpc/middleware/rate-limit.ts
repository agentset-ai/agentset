import type { AuthContext } from "../context";
import { AgentsetApiError } from "../../errors";
import { ratelimit } from "../../rate-limit";
import { setRateLimitHeaders } from "../legacy/headers";
import { mw } from "./meta";

/**
 * API keys: the organization's `apiRatelimit` requests per minute. The
 * headers go on every response from here on, errors included. Session
 * callers (the dashboard) never spend the organization's API quota.
 */
export const rateLimitMiddleware = mw<AuthContext>().middleware(
  async ({ context, next }) => {
    const { principal } = context;
    if (principal.kind !== "apiKey") return next();

    const result = await ratelimit(
      principal.organization.apiRatelimit,
      "1 m",
    ).limit(principal.organization.id);

    setRateLimitHeaders(context.resHeaders, result);
    if (!result.success) {
      throw new AgentsetApiError({
        code: "rate_limit_exceeded",
        message: "Too many requests.",
      });
    }
    return next();
  },
);
