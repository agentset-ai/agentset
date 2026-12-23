/**
 * Helpers for hand-written Start server routes. A route that lacks a
 * request's method falls through to the app router (406 or an HTML 200
 * shell), so each one answers every method itself.
 */
import { allowHeader } from "@agentset/api/orpc/legacy/headers";

type Handler = (ctx: { request: Request }) => Response | Promise<Response>;

/** 405 with no body and an `Allow` header (M-16). */
export const methodNotAllowed = (allow: string) => () =>
  new Response(null, { status: 405, headers: { Allow: allow } });

const optionsAllow = (allow: string) => () =>
  new Response(null, { status: 204, headers: { Allow: allow } });

/**
 * A route's handlers by method (HEAD runs GET, without the body), plus
 * OPTIONS 204 + `Allow` (as Next answers it) and any other method 405 +
 * `Allow`.
 */
export const methodHandlers = <M extends "GET" | "POST">(
  handlers: Record<M, Handler>,
) => {
  const allow = allowHeader(Object.keys(handlers));
  return {
    ...handlers,
    OPTIONS: optionsAllow(allow),
    ANY: methodNotAllowed(allow),
  };
};

/** Handlers of a GET route (see methodHandlers). */
export const getOnlyHandlers = (GET: Handler) => methodHandlers({ GET });

/**
 * Every method: a bare 404 that no cache keeps, for paths only files
 * served (catch-all routes ahead of the dashboard's `$slug` pages).
 */
export const notFoundHandlers = {
  ANY: () =>
    new Response("Not Found", {
      status: 404,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
      },
    }),
};
