import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from "@tanstack/react-start";

import { logUnhandledError } from "./lib/start/errors";
import { needsCsrfCheck, trailingSlashRedirect } from "./lib/start/request";

/**
 * First: errors of the whole request pipeline are logged through
 * logRequestError (EU redaction), never raw by Start.
 */
const errorLogMiddleware = createMiddleware({ type: "request" }).server(
  async ({ request, next }) => {
    try {
      return await next();
    } catch (error) {
      if (request.signal.aborted) throw error;
      throw logUnhandledError(error, request);
    }
  },
);

/**
 * A custom start.ts turns off Start's default CSRF middleware, so it is
 * added here, scoped to server functions and `/api/rpc/*` (S-7).
 */
const csrfMiddleware = createCsrfMiddleware({ filter: needsCsrfCheck });

/**
 * Host-level request rules. Stub until L3-07 adds the A1–A3 session-cookie
 * redirects (skipping static files, `/api/*` and `/_serverFn/*`).
 */
const hostMiddleware = createMiddleware({ type: "request" }).server(
  ({ request, next }) => trailingSlashRedirect(request.url) ?? next(),
);

export const startInstance = createStart(() => ({
  requestMiddleware: [errorLogMiddleware, csrfMiddleware, hostMiddleware],
  functionMiddleware: [],
}));
