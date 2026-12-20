import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from "@tanstack/react-start";

import { logUnhandledError, sanitizeServerFnError } from "./lib/start/errors";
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
 * Host-level request rules: the trailing-slash 308, then the app host's
 * entry rules A1–A3 (session-cookie redirects; not for static files,
 * `/api/*`, `/_serverFn/*` or hostings).
 */
const hostMiddleware = createMiddleware({ type: "request" }).server(
  async ({ request, next }) => {
    const trailingSlash = trailingSlashRedirect(request.url);
    if (trailingSlash) return trailingSlash;

    const { appEntryResponse } = await import("./lib/start/app-entry.server");
    return (await appEntryResponse(request)) ?? next();
  },
);

/**
 * Every server function, called from the browser or by SSR for a route:
 * an error it throws reaches the browser as a bare 500 error, logged here
 * (src/lib/start/errors.ts).
 */
const serverFnErrorMiddleware = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    try {
      return await next();
    } catch (error) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- redirects and not-founds pass through to the router
      throw sanitizeServerFnError(error);
    }
  },
);

export const startInstance = createStart(() => ({
  requestMiddleware: [errorLogMiddleware, csrfMiddleware, hostMiddleware],
  functionMiddleware: [serverFnErrorMiddleware],
}));
