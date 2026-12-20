import { QueryClient } from "@tanstack/react-query";

import { retryQuery } from "./query-retry";

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        // no refetch right after the first render
        staleTime: 30 * 1000,
        retry: retryQuery,
      },
    },
  });

let browserQueryClient: QueryClient | undefined;

/** A new client per server render; one for the page's lifetime in the browser. */
export const getQueryClient = () => {
  if (typeof window === "undefined") return createQueryClient();
  return (browserQueryClient ??= createQueryClient());
};
