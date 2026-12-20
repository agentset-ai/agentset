import { LoginPage } from "@/features/auth/components/login-page";
import { pageHead } from "@/lib/seo";
import { enterApp } from "@/lib/start/app-entry.functions";
import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * The app's login. M-9: the return path is `?r=`; `?redirect=` is mapped
 * to it. A signed-in user goes to `/` (A2): on page loads the request
 * middleware, on client navigations the server decides.
 */
export const Route = createFileRoute("/login")({
  beforeLoad: async ({ location, context }) => {
    const search = new URLSearchParams(location.searchStr);
    const legacy = search.get("redirect");
    if (legacy !== null && !search.has("r")) {
      search.delete("redirect");
      search.set("r", legacy);
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own redirects
      throw redirect({ href: `/login?${search.toString()}` });
    }
    if (typeof window === "undefined") return;
    await enterApp(context.queryClient, "/login");
  },
  head: () => pageHead("login"),
  component: LoginPage,
});
