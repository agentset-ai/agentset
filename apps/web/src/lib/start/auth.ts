import { waitUntil } from "@vercel/functions";

import { logError } from "@agentset/utils";

import { createAuthModule } from "../auth-core";

/**
 * better-auth on TanStack Start; work after the response is handed to the
 * platform's `waitUntil` (Next's `after()` in lib/auth.ts).
 */
export const {
  makeAuth,
  auth,
  getAppSession,
  loadSessionForHost,
  getSessionForHost,
} = createAuthModule((task) => {
  void waitUntil(
    task().catch((error: unknown) =>
      logError("Failed to run work after the response", error),
    ),
  );
});
