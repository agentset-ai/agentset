/**
 * The app host's entry rules on TanStack Start (A1–A3, lib/app-entry.ts):
 * page loads in the request middleware (src/start.ts), client navigations
 * to `/`, `/login` and the dashboard through the `getAppEntry` server
 * function. Server-only.
 */
import { getRequestHeaders, setCookie } from "@tanstack/react-start/server";
import { getSessionCookie } from "better-auth/cookies";

import { getDefaultOrganizationSlug } from "@agentset/api/hosting/default-org";

import type { AppEntryPath } from "./app-entry.functions";
import { defaultOrganizationInput, resolveAppEntry } from "../app-entry";
import { loadSessionForHost } from "../auth";
import { HOSTING_PREFIX } from "../constants";
import { hostKind, isHostingSubtree, isPassthroughPath } from "../host-rewrite";
import {
  DELETED_COOKIE,
  getHostSession,
  SESSION_COOKIES,
} from "../host-session";
import { isApiPath } from "./request";

/**
 * Paths of the app host the rules apply to: not static files, `/api` and
 * `/api/*` in any case or encoding, or server functions (H1), path-mode
 * hostings, or the internal hosting subtree (a direct 404, M-12).
 */
export const appEntryApplies = (pathname: string) =>
  !isPassthroughPath(pathname) &&
  !isApiPath(pathname) &&
  !pathname.startsWith(HOSTING_PREFIX) &&
  !isHostingSubtree(pathname);

/** Deletes the session cookie of a visitor the lookup found signed out. */
const deleteSessionCookie = () => {
  for (const name of SESSION_COOKIES) setCookie(name, "", DELETED_COOKIE);
};

/** The session of the request's cookies, with the request host's auth. */
const lookupSession = (headers: Headers) =>
  getHostSession(loadSessionForHost, headers, headers.get("host"));

const entryFor = (headers: Headers, path: string) =>
  resolveAppEntry({
    path,
    hasSessionCookie: !!getSessionCookie(headers),
    lookupSession: () => lookupSession(headers),
    defaultOrganizationSlug: (session) =>
      getDefaultOrganizationSlug(defaultOrganizationInput(session)),
  });

/**
 * A1–A3 for a request on the app host: a 307 or undefined (the page
 * renders), the cookie of a signed-out visitor deleted either way.
 */
export const appEntryResponse = async (request: Request) => {
  const { pathname } = new URL(request.url);
  if (hostKind(request.headers.get("host") ?? "") !== "app") return undefined;
  if (!appEntryApplies(pathname)) return undefined;

  const entry = await entryFor(request.headers, pathname);
  if (entry.clearCookie) deleteSessionCookie();
  if (entry.action === "render") return undefined;

  return new Response(null, {
    status: 307,
    headers: { location: entry.location },
  });
};

/**
 * Where a client navigation to `path` goes instead (null: it renders). `/`
 * and `/login` as on a page load; the dashboard needs a session: a missing
 * or signed-out one goes to `/login`, a failed lookup lets it through as
 * the cookie does on Next (its data is checked by the RPC route).
 */
export const resolveClientEntry = async (
  path: AppEntryPath,
): Promise<{ location: string | null }> => {
  const headers = getRequestHeaders();
  // the routes asking exist on app hosts only
  if (hostKind(headers.get("host") ?? "") !== "app") return { location: null };

  if (path !== "dashboard") {
    const entry = await entryFor(headers, path);
    if (entry.clearCookie) deleteSessionCookie();
    return { location: entry.action === "redirect" ? entry.location : null };
  }

  if (!getSessionCookie(headers)) return { location: "/login" };
  const result = await lookupSession(headers);
  if (result.state !== "signed-out") return { location: null };
  deleteSessionCookie();
  return { location: "/login" };
};
