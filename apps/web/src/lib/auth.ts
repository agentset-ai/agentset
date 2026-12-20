import { cache } from "react";
import { headers } from "next/headers";
import { after } from "next/server";
import { nextCookies } from "better-auth/next-js";

import { createAuthModule } from "./auth-core";

export { getAuthBaseUrl } from "./auth-core";

/**
 * better-auth on Next (until L3-11): cookies of server-side `auth.api`
 * calls go through `nextCookies()`, work after the response runs in
 * `after()`.
 */
export const {
  makeAuth,
  auth,
  getAppSession,
  loadSessionForHost,
  getSessionForHost,
  handleAuthRequest,
} = createAuthModule({ afterResponse: after, cookies: nextCookies });

export const getSession = cache(async (headersObj?: Headers) =>
  getAppSession(headersObj ?? (await headers())).catch(() => null),
);
