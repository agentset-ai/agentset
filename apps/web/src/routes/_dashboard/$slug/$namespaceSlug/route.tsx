import LayoutLoader from "@/components/layout/layout-loader";
import { ensureNamespace } from "@/features/namespaces/hooks";
import { createFileRoute, notFound, rootRouteId } from "@tanstack/react-router";

/**
 * A namespace's pages: they render with the namespace (`useNamespace()`)
 * already in the query cache; one the loader can't load (missing, deleted,
 * another organization's) is the whole-page 404, as `notFound()` in
 * DashboardPageWrapper gives on Next. Until then the dashboard frame shows
 * the loader of Next's `(dashboard)/loading.tsx`.
 */
export const Route = createFileRoute("/_dashboard/$slug/$namespaceSlug")({
  loader: async ({ context, params }) => {
    try {
      await ensureNamespace(context.queryClient, {
        orgSlug: params.slug,
        slug: params.namespaceSlug,
      });
    } catch {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own not-found
      throw notFound({ routeId: rootRouteId });
    }
  },
  pendingComponent: () => <LayoutLoader />,
});
