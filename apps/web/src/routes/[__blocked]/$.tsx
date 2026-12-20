import { createFileRoute, notFound } from "@tanstack/react-router";

/**
 * The app host's blocked paths (the internal `/_hosting` subtree, nested
 * under this prefix by src/lib/host-rewrite.ts): a 404 of their own, as
 * the dashboard's `$slug/$namespaceSlug/*` routes would match them.
 */
export const Route = createFileRoute("/__blocked/$")({
  beforeLoad: () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own not-found
    throw notFound();
  },
});
