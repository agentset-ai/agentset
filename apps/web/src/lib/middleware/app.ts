import type { NextFetchEvent, NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { parse } from "@/lib/middleware/utils";
import { getSessionCookie } from "better-auth/cookies";

import { getDefaultOrganizationSlug } from "@agentset/api/hosting/default-org";

import { HOSTING_PREFIX } from "../constants";
import { deleteSessionCookie, getMiddlewareSession } from "./get-session";
import HostingMiddleware from "./hosting";

export default async function AppMiddleware(
  req: NextRequest,
  event: NextFetchEvent,
) {
  const { path, fullPath } = parse(req);

  if (path.startsWith(HOSTING_PREFIX)) {
    return HostingMiddleware(req, event, "path");
  }

  const sessionCookie = getSessionCookie(req);
  const isLoginPage = path.startsWith("/login");
  // rewrite the path to /app
  const page = () =>
    NextResponse.rewrite(new URL(`/app.agentset.ai${fullPath}`, req.url));

  // if the user is not logged in, and is trying to access a dashboard page, redirect to login
  if (!sessionCookie) {
    return isLoginPage || path.startsWith("/invitation")
      ? page()
      : NextResponse.redirect(new URL("/login", req.url));
  }

  if (!isLoginPage && path !== "/") return page();

  // a cookie isn't a session: it may no longer resolve (bad signature,
  // expired or deleted session)
  const result = await getMiddlewareSession(req);

  if (result.state !== "signed-in") {
    // show the login page instead of sending /login to / and back; delete the
    // cookie only once the lookup confirms it has no session
    const res = isLoginPage
      ? page()
      : NextResponse.redirect(new URL("/login", req.url));
    return result.state === "signed-out" ? deleteSessionCookie(res) : res;
  }

  // if the user is logged in, and is trying to access the login page, redirect to dashboard
  if (isLoginPage) {
    return NextResponse.redirect(new URL("/", req.url));
  }

  // redirect to the default org
  const { session } = result;
  const orgSlug = await getDefaultOrganizationSlug({
    userId: session.user.id,
    activeOrganizationId: session.session.activeOrganizationId ?? null,
  });

  if (orgSlug) return NextResponse.redirect(new URL(`/${orgSlug}`, req.url));
  return NextResponse.redirect(new URL("/create-organization", req.url));
}
