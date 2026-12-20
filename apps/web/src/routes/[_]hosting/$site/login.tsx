import { HostingLoginPage } from "@/features/hosting-site/components/login-page";
import { pageHead } from "@/lib/seo";
import { hostingRouteDecision } from "@/lib/start/hosting-route";
import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * The hosting's email-code login. R:SS§5.3b: a public hosting, or a
 * visitor with a session, goes home (any query string included).
 */
export const Route = createFileRoute("/_hosting/$site/login")({
  beforeLoad: ({ context, params }) => {
    const decision = hostingRouteDecision(context.hostingPage, {
      site: params.site,
      isLogin: true,
    });
    if (decision.action === "hosting-home") {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own redirects
      throw redirect({ to: "/_hosting/$site", params });
    }
  },
  head: () => pageHead("hostingLogin"),
  component: HostingLoginPage,
});
