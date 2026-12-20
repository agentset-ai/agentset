import { isORPCErrorCode } from "@/lib/orpc";
import { QueryClient } from "@tanstack/react-query";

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

export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        // no refetch right after the first render
        staleTime: 30 * 1000,
        retry: (failureCount, error) =>
          failureCount < MAX_RETRIES && !isFinal(error),
      },
    },
  });

let browserQueryClient: QueryClient | undefined;

/** A new client per server render; one for the page's lifetime in the browser. */
export const getQueryClient = () => {
  if (typeof window === "undefined") return createQueryClient();
  return (browserQueryClient ??= createQueryClient());
};
