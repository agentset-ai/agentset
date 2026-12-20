/**
 * What the hosting routes do with a page's lookup (`getHostingPage`), in
 * one place: `routes/[_]hosting/$site/route.tsx` and its `login.tsx` act on
 * it, and the in-process page-load tests replay it (R:SS§5.3).
 */
import { HOSTING_PREFIX } from "@/lib/constants";

import type { HostingPageResult } from "./hosting.server";

export type HostingRouteDecision =
  /** an unknown hosting: the hosting 404 */
  | { action: "not-found" }
  /** path mode without a usable session: the app's login, back here after */
  | { action: "app-login"; href: string }
  /** a custom domain without a usable session: the domain's own login page */
  | { action: "hosting-login" }
  /** the login page of a public hosting, or of a signed-in visitor */
  | { action: "hosting-home" }
  /** not-allowed renders in place */
  | { action: "render"; page: "content" | "login" | "not-allowed" };

export const hostingRouteDecision = (
  page: HostingPageResult,
  { site, isLogin }: { site: string; isLogin: boolean },
): HostingRouteDecision => {
  if (page.status === "not-found") return { action: "not-found" };
  if (page.status === "login") {
    if (isLogin) return { action: "render", page: "login" };
    return site.startsWith("s.")
      ? {
          action: "app-login",
          href: `/login?r=${encodeURIComponent(`${HOSTING_PREFIX}${page.slug}`)}`,
        }
      : { action: "hosting-login" };
  }
  if (isLogin) return { action: "hosting-home" };
  return {
    action: "render",
    page: page.status === "not-allowed" ? "not-allowed" : "content",
  };
};
