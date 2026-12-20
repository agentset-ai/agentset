import type { NextFetchEvent, NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { parse } from "@/lib/middleware/utils";
import { getSessionCookie } from "better-auth/cookies";

import type { HostingLookup } from "@agentset/api/hosting/resolve";
import { canAccessHosting } from "@agentset/api/hosting/access";
import { resolveHosting } from "@agentset/api/hosting/resolve";

import type { MiddlewareSession } from "./get-session";
import { HOSTING_PREFIX } from "../constants";
import { deleteSessionCookie, getMiddlewareSession } from "./get-session";

export default async function HostingMiddleware(
  req: NextRequest,
  event: NextFetchEvent,
  mode: "domain" | "path" = "domain",
) {
  const { path, fullPath: _fullPath } = parse(req);

  let lookup: HostingLookup;
  let fullPath = _fullPath;
  if (mode === "domain") {
    // the raw Host: resolveHosting normalizes it, once
    lookup = { mode: "domain", value: req.headers.get("host") ?? "" };
  } else {
    // fullPath will looks like this: /a/my-slug/...
    // we need to get the slug and the rest of the path
    const slug = path.replace(HOSTING_PREFIX, "").split("/")[0] ?? "";
    fullPath = fullPath.replace(`${HOSTING_PREFIX}${slug}`, "");
    if (fullPath === "") fullPath = "/";

    lookup = { mode: "slug", value: slug };
  }

  // K8: misses aren't cached; stored in the background
  const hosting = await resolveHosting(lookup, {
    waitUntil: (promise) => event.waitUntil(promise),
  });

  // 404
  if (!hosting)
    return NextResponse.rewrite(new URL(`/hosting-not-found`, req.url));

  const sessionCookie = getSessionCookie(req);
  // a cookie isn't a session: it may no longer resolve (bad signature,
  // expired or deleted session); only protected hostings check it
  const result: MiddlewareSession = !sessionCookie
    ? { state: "signed-out" }
    : hosting.protected
      ? await getMiddlewareSession(req)
      : { state: "unknown" };
  // delete the cookie only once the lookup confirms it has no session
  const withoutDeadCookie = (res: NextResponse) =>
    sessionCookie && result.state === "signed-out"
      ? deleteSessionCookie(res)
      : res;

  if (fullPath === "/login") {
    // if the domain is not protected, or the visitor is signed in
    // AND the path is /login, redirect to /
    if (!hosting.protected || result.state === "signed-in") {
      const homeUrl = new URL(
        mode === "domain" ? "/" : `${HOSTING_PREFIX}${hosting.slug}`,
        req.url,
      );
      return NextResponse.redirect(homeUrl);
    }

    // otherwise, rewrite to the login page
    return withoutDeadCookie(
      NextResponse.rewrite(new URL(`/${hosting.id}${fullPath}`, req.url)),
    );
  }

  if (hosting.protected) {
    // if the hosting is protected and there is no session, redirect to login
    if (result.state !== "signed-in") {
      const loginUrl = new URL(
        `/login${mode === "path" ? `?r=${encodeURIComponent(`${HOSTING_PREFIX}${hosting.slug}`)}` : ""}`,
        req.url,
      );
      return withoutDeadCookie(NextResponse.redirect(loginUrl));
    }

    // if the user is not allowed to access this domain, rewrite to not-allowed
    if (!(await canAccessHosting(hosting, result.session.user))) {
      return NextResponse.rewrite(
        new URL(`/${hosting.id}/not-allowed`, req.url),
      );
    }
  }

  // rewrite to the custom domain
  return NextResponse.rewrite(new URL(`/${hosting.id}${fullPath}`, req.url));
}
