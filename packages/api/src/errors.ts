import type { z } from "zod/v4";
import { generateErrorMessage } from "zod-error";
import { ZodError } from "zod/v4";

import type { ErrorCode, ErrorResponse } from "@agentset/api-contract/errors";
import {
  docUrl as codeDocUrl,
  docErrorUrl,
  errorCodeToHttpStatus,
} from "@agentset/api-contract/errors";
import { NotFoundError } from "@agentset/db/drizzle";
import { isProviderUnavailableError } from "@agentset/engine/errors";
import { capitalize, isEuRegion, logError } from "@agentset/utils";

import { zod43Message } from "./zod-messages";

export {
  ErrorCode,
  errorSchemaFactory,
  httpStatusToErrorCode,
} from "@agentset/api-contract/errors";
export type { ErrorCodes, ErrorResponse } from "@agentset/api-contract/errors";

const NOT_FOUND_MESSAGE = "The requested resource was not found.";

export class AgentsetApiError extends Error {
  public readonly code: z.infer<typeof ErrorCode>;
  public readonly docUrl?: string;

  constructor({
    code,
    message,
    docUrl,
  }: {
    code: z.infer<typeof ErrorCode>;
    message: string;
    docUrl?: string;
  }) {
    super(message);
    this.code = code;
    this.docUrl = docUrl ?? codeDocUrl(code);
  }
}

export function fromZodError(error: ZodError): Pick<ErrorResponse, "error"> {
  const issues = error.issues.map((issue) => ({
    ...issue,
    message: zod43Message(issue),
  }));
  return {
    error: {
      code: "unprocessable_entity",
      message: generateErrorMessage(issues, {
        maxErrors: 1,
        delimiter: {
          component: ": ",
        },
        path: {
          enabled: true,
          type: "objectNotation",
          label: "",
        },
        code: {
          enabled: true,
          label: "",
        },
        message: {
          enabled: true,
          label: "",
        },
      }),
      doc_url: `${docErrorUrl}#unprocessable-entity`,
    },
  };
}

/** The "API error occurred" line handleApiError writes (EU: redacted). */
export function logApiError(error: unknown) {
  if (isEuRegion) {
    logError("API error occurred", error);
  } else {
    console.error(
      "API error occurred",
      (error as { message?: unknown } | null | undefined)?.message,
    );
  }
}

/** Logs the error (logApiError), then maps it as toApiError does. */
export function handleApiError(
  error: unknown,
): Pick<ErrorResponse, "error"> & { status: number } {
  logApiError(error);
  return toApiError(error);
}

/** The error response (code, message, doc_url) and status of an error. */
export function toApiError(
  error: any,
): Pick<ErrorResponse, "error"> & { status: number } {
  // Zod errors
  if (error instanceof ZodError) {
    return {
      ...fromZodError(error),
      status: errorCodeToHttpStatus.unprocessable_entity,
    };
  }

  // AgentsetApiError errors
  if (error instanceof AgentsetApiError) {
    return {
      error: {
        code: error.code,
        message: error.message,
        doc_url: error.docUrl,
      },
      status: errorCodeToHttpStatus[error.code],
    };
  }

  // Providers or models this deployment doesn't offer
  if (isProviderUnavailableError(error)) {
    return {
      error: {
        code: "bad_request",
        message: error.message,
        doc_url: `${docErrorUrl}#bad-request`,
      },
      status: errorCodeToHttpStatus.bad_request,
    };
  }

  // A row a Drizzle write needed is gone (R8: updateOrThrow, firstOrThrow),
  // which Prisma reported as P2025. Its message is internal: the response
  // carries the generic one.
  if (error instanceof NotFoundError) {
    return {
      error: {
        code: "not_found",
        message: NOT_FOUND_MESSAGE,
        doc_url: `${docErrorUrl}#not-found`,
      },
      status: 404,
    };
  }

  // Prisma record not found error (services not on Drizzle yet, L4-08/L4-09)
  if (error.code === "P2025") {
    return {
      error: {
        code: "not_found",
        message: error?.meta?.cause || error.message || NOT_FOUND_MESSAGE,
        doc_url: `${docErrorUrl}#not-found`,
      },
      status: 404,
    };
  }

  // Fallback
  // Unhandled errors are not user-facing, so we don't expose the actual error
  return {
    error: {
      code: "internal_server_error",
      message:
        "An internal server error occurred. Please contact our support if the problem persists.",
      doc_url: `${docErrorUrl}#internal-server-error`,
    },
    status: 500,
  };
}

export const exceededLimitError = ({
  plan,
  limit,
  type,
}: {
  plan: string;
  limit: number;
  type: "retrievals" | "api" | "pages";
}) => {
  return `You've reached your ${
    type === "retrievals" ? "monthly" : ""
  } limit of ${limit} ${
    limit === 1 ? type.slice(0, -1) : type
  } on the ${capitalize(plan)} plan. Please upgrade to add more ${type}.`;
};
