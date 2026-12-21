import type { ErrorComponentProps } from "@tanstack/react-router";
import { QueryClient } from "@tanstack/react-query";
import { createRouter, useRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";

import { ErrorPage } from "./components/error-page";
import { hostRewrite } from "./lib/host-rewrite";
import { retryQuery } from "./lib/query-retry";
import { NotFound } from "./lib/start/not-found";
import { routeTree } from "./routeTree.gen";

/** global-error.tsx: a retry runs the failed loaders again too. */
function RouteError({ reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <ErrorPage
      onRetry={() => {
        reset();
        void router.invalidate();
      }}
    />
  );
}

/** One router and query client per request (server) or page load (browser). */
export function getRouter() {
  const queryClient = new QueryClient({
    defaultOptions: {
      // as the dashboard's (lib/query-client.ts): no refetch right after
      // hydration, no retries of final oRPC errors
      queries: { staleTime: 30 * 1000, retry: retryQuery },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    rewrite: hostRewrite,
    defaultPreload: "intent",
    // the query client decides freshness
    defaultPreloadStaleTime: 0,
    scrollRestoration: true,
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: NotFound,
  });
  setupRouterSsrQueryIntegration({ router, queryClient });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
