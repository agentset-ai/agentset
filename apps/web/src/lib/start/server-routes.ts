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
 * Handlers of a GET route: GET (HEAD runs it, without the body), OPTIONS
 * 204 + `Allow` (as Next answers it), any other method 405 + `Allow`.
 */
export const getOnlyHandlers = (GET: Handler) => {
  const allow = allowHeader(["GET"]);
  return {
    GET,
    OPTIONS: optionsAllow(allow),
    ANY: methodNotAllowed(allow),
  };
};
