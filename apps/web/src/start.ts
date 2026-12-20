import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from "@tanstack/react-start";

import { apiTrailingSlashRedirect, needsCsrfCheck } from "./lib/start/request";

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
  ({ request, next }) => apiTrailingSlashRedirect(request.url) ?? next(),
);

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware, hostMiddleware],
  functionMiddleware: [],
}));
