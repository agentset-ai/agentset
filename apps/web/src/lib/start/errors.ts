/**
 * Errors of the Start request pipeline (server routes, request middleware,
 * SSR). Start answers an error without an HTTP status with a 500 and logs
 * it raw (`console.error`), so every such error is logged here instead,
 * through logRequestError (EU: summary only), and handed back to Start
 * marked as a 500: the same response, no raw log.
 */
import { isNotFound, isRedirect } from "@tanstack/react-router";

import { logRequestError } from "@agentset/api/log";

const httpStatus = (value: unknown) =>
  typeof value === "number" && value >= 400 && value <= 599;

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;

/**
 * Errors Start answers without logging: a thrown Response (redirects
 * included) or an error carrying a 4xx/5xx status, as Start reads it
 * (`status` or `statusCode`, on the error or its `cause`).
 */
export const isAnsweredError = (error: unknown) =>
  error instanceof Response ||
  [error, field(error, "cause")].some(
    (value) =>
      httpStatus(field(value, "status")) ||
      httpStatus(field(value, "statusCode")),
  );

/**
 * Logs an error Start would log raw and returns what to rethrow: the error
 * itself when Start answers it unlogged, else a bare 500 error.
 */
export const logUnhandledError = (error: unknown, request: Request) => {
  if (isAnsweredError(error)) return error;
  logRequestError("Unhandled request error", error, {
    method: request.method,
  });
  return Object.assign(new Error("Internal Server Error"), { status: 500 });
};

/**
 * What a server function's caller gets for an error it threw: Start sends
 * the thrown value to the browser, own properties and stack included
 * (serialized into the response, or into the page when SSR ran the
 * function for a route), so an unexpected error, whose message can carry
 * database or provider details, is logged here and replaced with a bare
 * 500 error without a stack. Redirects, not-founds and thrown Responses
 * pass unchanged: the router handles them.
 */
export const sanitizeServerFnError = (error: unknown) => {
  if (error instanceof Response || isRedirect(error) || isNotFound(error)) {
    return error;
  }
  logRequestError("Server function error", error);
  const sanitized = Object.assign(new Error("Internal Server Error"), {
    status: 500,
  });
  delete sanitized.stack;
  return sanitized;
};
