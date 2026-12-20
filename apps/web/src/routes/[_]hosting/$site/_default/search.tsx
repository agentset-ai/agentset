import SearchPage from "@/features/hosting-site/components/search-page";
import { createFileRoute, notFound } from "@tanstack/react-router";

export const Route = createFileRoute("/_hosting/$site/_default/search")({
  beforeLoad: ({ context }) => {
    const page = context.hostingPage;
    if (page.status === "ok" && !page.hosting.searchEnabled) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own not-found
      throw notFound();
    }
  },
  component: SearchPage,
});
