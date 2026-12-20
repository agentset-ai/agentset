import { cache } from "react";
import { headers } from "next/headers";
import { after } from "next/server";

import { createAuthModule } from "./auth-core";

export { getAuthBaseUrl } from "./auth-core";

/** better-auth on Next; work after the response runs in `after()`. */
export const {
  makeAuth,
  auth,
  getAppSession,
  loadSessionForHost,
  getSessionForHost,
} = createAuthModule(after);

export const getSession = cache(async (headersObj?: Headers) =>
  getAppSession(headersObj ?? (await headers())).catch(() => null),
);
