import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";

import { hostRewrite } from "./lib/host-rewrite";
import { routeTree } from "./routeTree.gen";

/** One router and query client per request (server) or page load (browser). */
export function getRouter() {
  const queryClient = new QueryClient({
    // as the dashboard's (lib/query-client.ts): no refetch right after hydration
    defaultOptions: { queries: { staleTime: 30 * 1000 } },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    rewrite: hostRewrite,
    defaultPreload: "intent",
    // the query client decides freshness
    defaultPreloadStaleTime: 0,
    scrollRestoration: true,
    // the app's not-found page arrives with the app shell (L3-07)
    defaultNotFoundComponent: () => <p>Not found</p>,
  });
  setupRouterSsrQueryIntegration({ router, queryClient });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
