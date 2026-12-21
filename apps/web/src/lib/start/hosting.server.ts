/**
 * What a hosting page shows on TanStack Start, decided from the hosting as
 * stored now (never the route cache) and the request's session: the same
 * decisions as the Next proxy (src/lib/middleware/hosting.ts), with the
 * R:SS§5.3 fixes. Server-only: called from the `getHostingPage` server
 * function.
 */
import type { PublicHosting } from "@/contexts/hosting-context";
import type { HeadInput } from "@/lib/seo";
import { toPublicHosting } from "@/features/hosting-site/lib/public-hosting";
import { getRequestHeaders, setCookie } from "@tanstack/react-start/server";
import { getSessionCookie } from "better-auth/cookies";

import type { HostingPageLookup } from "@agentset/api/hosting/page";
import { normalizeHost } from "@agentset/api/hosting/normalize-host";
import {
  findHostingPage,
  getHostingPageAccess,
} from "@agentset/api/hosting/page";

import {
  DELETED_COOKIE,
  getHostSession,
  SESSION_COOKIES,
} from "../host-session";
import { isAppHost } from "../session-host";
import { loadSessionForHost } from "./auth";

export type HostingPageResult =
  | { status: "ok"; hosting: PublicHosting; head: HeadInput }
  // no usable session; `slug` (path mode only) for the login redirect
  | { status: "login"; slug: string | null }
  | { status: "not-allowed" }
  | { status: "not-found" };

const NOT_FOUND: HostingPageResult = { status: "not-found" };

/** The longest host name; no hosting slug or custom domain is longer. */
const MAX_VALUE_LENGTH = 253;

// eslint-disable-next-line no-control-regex -- the characters it rejects
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * Whether a `$site` value can name a hosting at all. Anything else is not
 * found without a lookup: Postgres rejects a NUL byte in a query, and a
 * failed lookup would answer the visitor with an error, not the 404.
 */
const isHostingValue = (value: string) =>
  value.length > 0 &&
  value.length <= MAX_VALUE_LENGTH &&
  !CONTROL_CHARS.test(value);

/**
 * The hosting a `$site` param names: `d.<host>` only on that host (the host
 * rewrite builds it from the request host; a server function call could
 * name any), `s.<slug>` only on app hosts. The host is normalized once, as
 * the Next proxy did: `www.www.docs.acme.com` is not `docs.acme.com`
 * (findHostingPage would strip a second `www.`).
 */
const lookupFor = (site: string, host: string): HostingPageLookup | null => {
  const value = site.slice(2);
  if (!isHostingValue(value)) return null;
  if (site.startsWith("d.")) {
    return value === host && normalizeHost(value) === value
      ? { mode: "domain", value }
      : null;
  }
  if (site.startsWith("s.")) {
    return isAppHost(host) ? { mode: "slug", value } : null;
  }
  return null;
};

/** Deletes the session cookie of a visitor the lookup found signed out. */
const deleteSessionCookie = () => {
  for (const name of SESSION_COOKIES) setCookie(name, "", DELETED_COOKIE);
};

/**
 * The signed-in user of a request to a protected hosting, through the auth
 * instance of the request host: only a cookie the lookup confirms has no
 * session is deleted (three states, as the Next proxy).
 */
const loadUser = async (headers: Headers, host: string | undefined) => {
  if (!getSessionCookie(headers)) return null;

  const result = await getHostSession(loadSessionForHost, headers, host);
  if (result.state === "signed-out") deleteSessionCookie();
  return result.state === "signed-in" ? result.session.user : null;
};

export const loadHostingPage = async (
  site: string,
): Promise<HostingPageResult> => {
  const headers = getRequestHeaders();
  const rawHost = headers.get("host") ?? undefined;
  const lookup = lookupFor(site, normalizeHost(rawHost ?? ""));
  if (!lookup) return NOT_FOUND;

  const hosting = await findHostingPage(lookup);
  if (!hosting) return NOT_FOUND;

  const access = await getHostingPageAccess(hosting, () =>
    loadUser(headers, rawHost),
  );
  if (access === "login") {
    // a custom domain's visitor isn't told the slug
    return {
      status: "login",
      slug: lookup.mode === "slug" ? hosting.slug : null,
    };
  }
  if (access === "not-allowed") return { status: "not-allowed" };

  return {
    status: "ok",
    hosting: toPublicHosting(hosting),
    // the Next hosting layout's generateMetadata
    head: {
      title:
        hosting.ogTitle || hosting.title || hosting.namespace.organization.name,
      description: hosting.ogDescription || undefined,
      image: hosting.ogImage || hosting.logo || undefined,
      icon: hosting.logo || undefined,
    },
  };
};
