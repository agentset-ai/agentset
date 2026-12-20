import { isORPCErrorCode } from "@/lib/orpc";
import {
  defaultShouldDehydrateQuery,
  QueryClient,
} from "@tanstack/react-query";
import SuperJSON from "superjson";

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
        // With SSR, we usually want to set some default staleTime
        // above 0 to avoid refetching immediately on the client
        staleTime: 30 * 1000,
        retry: (failureCount, error) =>
          failureCount < MAX_RETRIES && !isFinal(error),
      },
      dehydrate: {
        serializeData: SuperJSON.serialize,
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) ||
          query.state.status === "pending",
        shouldRedactErrors: () => {
          // We should not catch Next.js server errors
          // as that's how Next.js detects dynamic pages
          // so we cannot redact them.
          // Next.js also automatically redacts errors for us
          // with better digests.
          return false;
        },
      },
      hydrate: {
        deserializeData: SuperJSON.deserialize,
      },
    },
  });
