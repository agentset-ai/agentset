/** The rate-limit headers legacy sends on success and on every error from the rate-limit step on. */
export const RATE_LIMIT_HEADERS = [
  "Retry-After",
  "X-RateLimit-Limit",
  "X-RateLimit-Remaining",
  "X-RateLimit-Reset",
] as const;

export interface RateLimitResult {
  limit: number;
  remaining: number;
  reset: number;
}

/** `Retry-After` carries the reset timestamp too (legacy quirk, kept). */
export const setRateLimitHeaders = (
  headers: Headers | undefined,
  { limit, remaining, reset }: RateLimitResult,
) => {
  headers?.set("Retry-After", reset.toString());
  headers?.set("X-RateLimit-Limit", limit.toString());
  headers?.set("X-RateLimit-Remaining", remaining.toString());
  headers?.set("X-RateLimit-Reset", reset.toString());
};

/** `Content-Type` of every JSON response, exactly (SDKs compare it). */
export const JSON_CONTENT_TYPE = "application/json";

/** `Allow` for a path: its methods, HEAD when it has GET, and OPTIONS. */
export const allowHeader = (methods: Iterable<string>) => {
  const allowed = new Set(methods);
  if (allowed.has("GET")) allowed.add("HEAD");
  allowed.add("OPTIONS");
  return [...allowed].sort().join(", ");
};
