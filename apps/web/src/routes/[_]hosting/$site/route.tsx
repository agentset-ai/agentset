import type { NotFoundRouteProps } from "@tanstack/react-router";
import NotFoundPage from "@/components/not-found-page";
import HostingNotFound from "@/features/hosting-site/components/hosting-not-found-page";
import NotAllowed from "@/features/hosting-site/components/not-allowed-page";
import { HOSTING_PREFIX } from "@/lib/constants";
import { getHostingPage } from "@/lib/start/hosting.functions";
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
    if (page.status === "not-found") {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own not-found
      throw notFound({ data: UNKNOWN_HOSTING });
    }

    const isLogin = matches.some(
      (match) => match.routeId === "/_hosting/$site/login",
    );
    if (page.status === "login" && !isLogin) {
      // path mode → the app's login, back to the hosting after; a custom
      // domain → its own login page
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own redirects
      throw params.site.startsWith("s.")
        ? redirect({
            href: `/login?r=${encodeURIComponent(`${HOSTING_PREFIX}${page.slug}`)}`,
          })
        : redirect({ to: "/_hosting/$site/login", params });
    }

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
  return isUnknownHosting(data) ? <HostingNotFound /> : <NotFoundPage />;
}
