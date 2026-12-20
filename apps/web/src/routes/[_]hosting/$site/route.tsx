import type { NotFoundRouteProps } from "@tanstack/react-router";
import HostingNotFound from "@/features/hosting-site/components/hosting-not-found-page";
import NotAllowed from "@/features/hosting-site/components/not-allowed-page";
import { hostingRouteDecision } from "@/lib/start/hosting-route";
import { getHostingPage } from "@/lib/start/hosting.functions";
import { NotFound } from "@/lib/start/not-found";
import {
  createFileRoute,
  notFound,
  Outlet,
  redirect,
} from "@tanstack/react-router";

/**
 * Not-found data of an unknown hosting (vs. an unknown page of one); it
 * reaches the browser serialized, so it is compared by value.
 */
const UNKNOWN_HOSTING = { hosting: "unknown" } as const;

const isUnknownHosting = (data: unknown) =>
  typeof data === "object" &&
  data !== null &&
  "hosting" in data &&
  data.hosting === UNKNOWN_HOSTING.hosting;

/**
 * Every hosting page, internal path `/_hosting/<site>/*`: `s.<slug>` for
 * `/a/<slug>/*` on app hosts, `d.<host>` on custom domains (the router's
 * host rewrite, src/lib/host-rewrite.ts). The hosting and the visitor's
 * access are read fresh on every page load (F2); R:SS§5.3: an unknown
 * hosting is a 404 and not-allowed renders in place.
 */
export const Route = createFileRoute("/_hosting/$site")({
  beforeLoad: async ({ params, matches, context }) => {
    const page = await context.queryClient.query({
      queryKey: ["hosting-page", params.site],
      queryFn: () => getHostingPage({ data: { site: params.site } }),
      // client navigations between the hosting's pages; access is checked
      // again by its APIs
      staleTime: (query) => (query.state.data?.status === "ok" ? 30_000 : 0),
    });
    const decision = hostingRouteDecision(page, {
      site: params.site,
      isLogin: matches.some(
        (match) => match.routeId === "/_hosting/$site/login",
      ),
    });
    if (decision.action === "not-found") {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own not-found
      throw notFound({ data: UNKNOWN_HOSTING });
    }
    if (decision.action === "app-login") {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own redirects
      throw redirect({ href: decision.href });
    }
    if (decision.action === "hosting-login") {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own redirects
      throw redirect({ to: "/_hosting/$site/login", params });
    }

    // "hosting-home": the login page's beforeLoad redirects
    return { hostingPage: page };
  },
  headers: () => ({ "Cache-Control": "private, no-store" }),
  component: HostingLayout,
  notFoundComponent: HostingNotFoundPage,
});

function HostingLayout() {
  const { hostingPage } = Route.useRouteContext();
  return hostingPage.status === "not-allowed" ? <NotAllowed /> : <Outlet />;
}

function HostingNotFoundPage({ data }: NotFoundRouteProps) {
  return isUnknownHosting(data) ? <HostingNotFound /> : <NotFound />;
}
