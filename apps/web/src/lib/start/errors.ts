/**
 * Errors of the Start request pipeline (server routes, request middleware,
 * SSR). Start answers an error without an HTTP status with a 500 and logs
 * it raw (`console.error`), so every such error is logged here instead,
 * through logRequestError (EU: summary only), and handed back to Start
 * marked as a 500: the same response, no raw log.
 */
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
