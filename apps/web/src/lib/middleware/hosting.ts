import type { NextFetchEvent, NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { parse } from "@/lib/middleware/utils";
import { getSessionCookie } from "better-auth/cookies";
import { z } from "zod/v4";

import {
  HOSTING_CACHE_TTL,
  hostingCacheTag,
  runtimeCache,
} from "@agentset/api/cache/runtime-cache";
import { isEuRegion } from "@agentset/utils";

import type { Session } from "../auth-types";
import type { MiddlewareSession } from "./get-session";
import { HOSTING_PREFIX } from "../constants";
import { isAllowedHostingEmail } from "../hosting-access";
import { deleteSessionCookie, getMiddlewareSession } from "./get-session";
import {
  getInternalMiddlewareHeaders,
  getInternalMiddlewareUrl,
} from "./internal-api";

const hostingRouteSchema = z.object({
  id: z.string(),
  slug: z.string(),
  protected: z.boolean(),
  namespaceId: z.string(),
});

const hostingSchema = hostingRouteSchema.extend({
  allowedEmailDomains: z.array(z.string()),
  allowedEmails: z.array(z.string()),
});

type Hosting = z.infer<typeof hostingSchema>;

// on EU the lookup returns (and the cache holds) routing fields only, and
// access checks run in the internal route
type HostingRoute = z.infer<typeof hostingRouteSchema>;

const cachedHostingSchema: z.ZodType<Hosting | HostingRoute> = isEuRegion
  ? hostingRouteSchema
  : hostingSchema;

type HostingFilter = { key: string; mode: "domain" | "slug"; value: string };

const getHosting = async (
  req: NextRequest,
  filter: Pick<HostingFilter, "mode" | "value">,
) => {
  const searchParams = new URLSearchParams({
    mode: filter.mode,
    value: filter.value,
  });

  const response = await fetch(
    getInternalMiddlewareUrl(`/api/middleware/hosting?${searchParams}`),
    {
      headers: getInternalMiddlewareHeaders(req),
      cache: "no-store",
    },
  );

  if (!response.ok) {
    return null;
  }

  try {
    const data = (await response.json()) as { hosting: Hosting | null };
    return data.hosting;
  } catch {
    return null;
  }
};

const getIsHostingMember = async (
  req: NextRequest,
  filter: { userId: string; namespaceId: string },
) => {
  const searchParams = new URLSearchParams({
    userId: filter.userId,
    namespaceId: filter.namespaceId,
  });

  const response = await fetch(
    getInternalMiddlewareUrl(
      `/api/middleware/hosting/member?${searchParams.toString()}`,
    ),
    {
      headers: getInternalMiddlewareHeaders(req),
      cache: "no-store",
    },
  );

  if (!response.ok) {
    return false;
  }

  try {
    const data = (await response.json()) as { isMember: boolean };
    return data.isMember;
  } catch {
    return false;
  }
};

const getHasHostingAccess = async (
  req: NextRequest,
  filter: { hostingId: string; userId: string },
) => {
  const searchParams = new URLSearchParams({
    hostingId: filter.hostingId,
    userId: filter.userId,
  });

  const response = await fetch(
    getInternalMiddlewareUrl(
      `/api/middleware/hosting/access?${searchParams.toString()}`,
    ),
    {
      headers: getInternalMiddlewareHeaders(req),
      cache: "no-store",
    },
  );

  if (!response.ok) {
    return false;
  }

  try {
    const data = (await response.json()) as { hasAccess: boolean };
    return data.hasAccess;
  } catch {
    return false;
  }
};

const isAllowedHostingUser = async (
  req: NextRequest,
  hosting: Hosting | HostingRoute,
  session: Session,
) => {
  if (isEuRegion) {
    return getHasHostingAccess(req, {
      hostingId: hosting.id,
      userId: session.user.id,
    });
  }

  // if the user is not allowed to access this domain, check if they're a member in the organization as a last resort
  if (!isAllowedHostingEmail(hosting as Hosting, session.user.email)) {
    // check if they're members
    return getIsHostingMember(req, {
      userId: session.user.id,
      namespaceId: hosting.namespaceId,
    });
  }

  return true;
};

// K8: misses aren't cached; stored in the background
const getCachedHosting = (
  filter: HostingFilter,
  event: NextFetchEvent,
  req: NextRequest,
) =>
  runtimeCache.getOrSet<Hosting | HostingRoute>({
    key: filter.key,
    ttl: HOSTING_CACHE_TTL,
    schema: cachedHostingSchema,
    tags: (hosting) => [hostingCacheTag(hosting.id)],
    load: () => getHosting(req, filter),
    waitUntil: (promise) => event.waitUntil(promise),
  });

export default async function HostingMiddleware(
  req: NextRequest,
  event: NextFetchEvent,
  mode: "domain" | "path" = "domain",
) {
  const { domain, path, fullPath: _fullPath } = parse(req);

  let filter: HostingFilter;
  let fullPath = _fullPath;
  if (mode === "domain") {
    filter = {
      key: `domain:${domain}`,
      mode: "domain",
      value: domain,
    };
  } else {
    // fullPath will looks like this: /a/my-slug/...
    // we need to get the slug and the rest of the path
    const slug = path.replace(HOSTING_PREFIX, "").split("/")[0] ?? "";
    fullPath = fullPath.replace(`${HOSTING_PREFIX}${slug}`, "");
    if (fullPath === "") fullPath = "/";

    filter = {
      key: `slug:${slug}`,
      mode: "slug",
      value: slug,
    };
  }

  const hosting = await getCachedHosting(filter, event, req);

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
  // delete the cookie only once the route confirms it has no session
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

    const { session } = result;

    // if the user is not allowed to access this domain, rewrite to not-allowed
    if (!(await isAllowedHostingUser(req, hosting, session))) {
      return NextResponse.rewrite(
        new URL(`/${hosting.id}/not-allowed`, req.url),
      );
    }
  }

  // rewrite to the custom domain
  return NextResponse.rewrite(new URL(`/${hosting.id}${fullPath}`, req.url));
}
