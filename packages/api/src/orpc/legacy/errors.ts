import { ORPCError } from "@orpc/server";
import { ZodError } from "zod/v4";

import { docUrl } from "@agentset/api-contract/errors";

import type { ErrorCodes, ErrorResponse } from "../../errors";
import type { BaseContext } from "../context";
import {
  AgentsetApiError,
  ErrorCode,
  handleApiError,
  logApiError,
  toApiError,
} from "../../errors";
import { logRequestError } from "../../log";
import { JSON_CONTENT_TYPE } from "./headers";
import { INVALID_JSON_MESSAGE } from "./raw-body";

type LegacyCode = ErrorCodes;

const UPPER_TO_LEGACY: Partial<Record<string, LegacyCode>> = {
  BAD_REQUEST: "bad_request",
  UNAUTHORIZED: "unauthorized",
  FORBIDDEN: "forbidden",
  NOT_FOUND: "not_found",
  CONFLICT: "conflict",
  TOO_MANY_REQUESTS: "rate_limit_exceeded",
};

const isLegacyCode = (code: string): code is LegacyCode =>
  ErrorCode.safeParse(code).success;

const hasIssues = (value: unknown): value is { issues: ZodError["issues"] } =>
  !!value &&
  typeof value === "object" &&
  Array.isArray((value as { issues?: unknown }).issues);

/** What the legacy handlers would have thrown for an oRPC failure. */
export function unwrapForLegacy(error: unknown): unknown {
  if (!(error instanceof ORPCError)) return error;
  const { code, message, cause, data } = error as ORPCError<string, unknown>;
  // input and output validation: the zod issues → 422, like legacy parse()
  if (
    (code === "BAD_REQUEST" || code === "INTERNAL_SERVER_ERROR") &&
    hasIssues(cause)
  ) {
    return new ZodError(cause.issues);
  }
  // a body the codec could not decode
  if (code === "BAD_REQUEST" && message.startsWith("Malformed request")) {
    return new AgentsetApiError({
      code: "bad_request",
      message: INVALID_JSON_MESSAGE,
    });
  }
  // an error already in legacy shape (re-thrown by an interceptor)
  if (isLegacyCode(code)) {
    const docUrl = (data as { doc_url?: string } | undefined)?.doc_url;
    return new AgentsetApiError({ code, message, docUrl });
  }
  const mapped = UPPER_TO_LEGACY[code];
  if (mapped) return new AgentsetApiError({ code: mapped, message });
  // anything else (an arbitrary throw wrapped by oRPC) → generic 500
  return cause ?? error;
}

/** `{ status, error: { code, message, doc_url } }`, exactly as legacy. */
export const toLegacyError = (error: unknown) =>
  handleApiError(unwrapForLegacy(error));

/** OpenAPIHandler `customErrorResponseBodyEncoder`: the legacy error envelope. */
export const legacyErrorBody = (error: {
  code: string;
  message: string;
  data?: unknown;
}): ErrorResponse => ({
  success: false,
  error: {
    code: error.code as LegacyCode,
    message: error.message,
    doc_url: (error.data as { doc_url?: string } | undefined)?.doc_url,
  },
});

/**
 * Every failure, on both handlers, leaves as an ORPCError with the legacy
 * code, status, message and doc_url. Unknown errors become the generic 500
 * (RT-S9). Failures are logged with logRequestError and logApiError (EU:
 * type and IDs only): every one on REST, as the legacy handlers did; on
 * RPC (the dashboard) only those answered with a 5xx, as the previous
 * dashboard route did.
 */
export const legacyErrorInterceptor = async <T>({
  context,
  next,
}: {
  context: BaseContext;
  next: () => Promise<T>;
}): Promise<T> => {
  try {
    return await next();
  } catch (e) {
    const unwrapped = unwrapForLegacy(e);
    const { error, status } = toApiError(unwrapped);
    if (context.transport !== "rpc" || status >= 500) {
      logRequestError("API request failed", unwrapped, {
        organizationId: context.requestLog.organization?.id,
        routeName: context.requestLog.routeName,
      });
      logApiError(unwrapped);
    }
    throw new ORPCError(error.code, {
      status,
      message: error.message,
      data: { doc_url: error.doc_url },
      cause: e,
    });
  }
};

/** M-1: unknown `/v1/*` paths answer a JSON `not_found` (Next sends its HTML 404). */
export const NOT_FOUND_MESSAGE = "The requested endpoint does not exist.";

export const notFoundResponse = () => {
  const body: ErrorResponse = {
    success: false,
    error: {
      code: "not_found",
      message: NOT_FOUND_MESSAGE,
      doc_url: docUrl("not_found"),
    },
  };
  // explicit content type: Response.json adds a charset on some runtimes
  return new Response(JSON.stringify(body), {
    status: 404,
    headers: { "Content-Type": JSON_CONTENT_TYPE },
  });
};
