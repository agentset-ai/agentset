import { isORPCErrorCode } from "./orpc";

const MAX_RETRIES = 3;

/**
 * oRPC answers that a retry can't change (a 404 shows the not-found page
 * at once); anything else (a 500, the network) is retried as by default.
 */
const isFinal = (error: unknown) =>
  isORPCErrorCode(
    error,
    "bad_request",
    "not_found",
    "unauthorized",
    "forbidden",
    "rate_limit_exceeded",
    "conflict",
    "unprocessable_entity",
    "exceeded_limit",
    "invite_expired",
    "invite_pending",
  );

/** The `retry` of every query client (Next and Start). */
export const retryQuery = (failureCount: number, error: unknown) =>
  failureCount < MAX_RETRIES && !isFinal(error);
