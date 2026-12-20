import { waitUntil } from "@vercel/functions";
import { tanstackStartCookies } from "better-auth/tanstack-start";

import { logError } from "@agentset/utils";

import { createAuthModule } from "../auth-core";

/**
 * better-auth on TanStack Start: cookies of server-side `auth.api` calls go
 * through `tanstackStartCookies()` (last plugin); work after the response,
 * better-auth's deferred work included, goes to the platform's `waitUntil`
 * (Next's `after()` in lib/auth.ts). `session.cookieCache` stays off until
 * the auth secret is rotated (LS-2).
 */
export const {
  makeAuth,
  auth,
  getAppSession,
  loadSessionForHost,
  getSessionForHost,
  handleAuthRequest,
} = createAuthModule({
  afterResponse: (task) => {
    void waitUntil(
      task().catch((error: unknown) =>
        logError("Failed to run work after the response", error),
      ),
    );
  },
  cookies: tanstackStartCookies,
  backgroundTasks: (promise) => void waitUntil(promise),
});
