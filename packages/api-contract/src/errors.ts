import type { ZodOpenApiResponseObject } from "zod-openapi";
import { z } from "zod/v4";

export const ErrorCode = z.enum([
  "bad_request",
  "not_found",
  "internal_server_error",
  "unauthorized",
  "forbidden",
  "rate_limit_exceeded",
  "invite_expired",
  "invite_pending",
  "exceeded_limit",
  "conflict",
  "unprocessable_entity",
]);

const docsBase = "https://docs.agentset.ai";

export const docErrorUrl = `${docsBase}/api-reference/errors`;

/** Replaces only the first underscore: `#rate-limit_exceeded` is what clients see. */
export const docUrl = (code: z.infer<typeof ErrorCode>) =>
  `${docErrorUrl}#${code.replace("_", "-")}`;

export const errorCodeToHttpStatus: Record<
  z.infer<typeof ErrorCode>,
  number
> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  exceeded_limit: 403,
  not_found: 404,
  conflict: 409,
  invite_pending: 409,
  invite_expired: 410,
  unprocessable_entity: 422,
  rate_limit_exceeded: 429,
  internal_server_error: 500,
};

export const httpStatusToErrorCode = Object.fromEntries(
  Object.entries(errorCodeToHttpStatus).map(([code, status]) => [status, code]),
) as Record<number, z.infer<typeof ErrorCode>>;

const speakeasyErrorOverrides: Record<z.infer<typeof ErrorCode>, string> = {
  bad_request: "BadRequest",
  unauthorized: "Unauthorized",
  forbidden: "Forbidden",
  exceeded_limit: "ExceededLimit",
  not_found: "NotFound",
  conflict: "Conflict",
  invite_pending: "InvitePending",
  invite_expired: "InviteExpired",
  unprocessable_entity: "UnprocessableEntity",
  rate_limit_exceeded: "RateLimitExceeded",
  internal_server_error: "InternalServerError",
};

const _ErrorSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: ErrorCode.meta({
      description: "A short code indicating the error code returned.",
      example: "not_found",
    }),
    message: z.string().meta({
      description: "A human readable error message.",
      example: "The requested resource was not found.",
    }),
    doc_url: z
      .string()
      .optional()
      .meta({
        description: "A URL to more information about the error code reported.",
        example: `${docsBase}/api-reference`,
      }),
  }),
});

export type ErrorResponse = z.infer<typeof _ErrorSchema>;
export type ErrorCodes = z.infer<typeof ErrorCode>;

/**
 * The error response of `code`'s status. Its `code` enum lists every code
 * with that status, so SDKs generated from the spec accept `exceeded_limit`
 * (403) and `invite_pending` (409), which the public API never sends (B-8).
 */
export const errorSchemaFactory = (
  code: z.infer<typeof ErrorCode>,
  description: string,
): ZodOpenApiResponseObject => {
  const status = errorCodeToHttpStatus[code];
  const codes = [
    code,
    ...ErrorCode.options.filter(
      (other) => other !== code && errorCodeToHttpStatus[other] === status,
    ),
  ];

  return {
    id: status.toString(),
    description,
    content: {
      "application/json": {
        schema: {
          "x-speakeasy-name-override": speakeasyErrorOverrides[code],
          type: "object",
          properties: {
            success: {
              type: "boolean",
              example: false,
            },
            error: {
              type: "object",
              properties: {
                code: {
                  type: "string",
                  enum: codes,
                  description:
                    "A short code indicating the error code returned.",
                  example: code,
                },
                message: {
                  "x-speakeasy-error-message": true,
                  type: "string",
                  description:
                    "A human readable explanation of what went wrong.",
                  example: "The requested resource was not found.",
                },
                doc_url: {
                  type: "string",
                  description:
                    "A link to our documentation with more details about this error code",
                  example: docUrl(code),
                },
              },
              required: ["code", "message"],
            },
          },
          required: ["success", "error"],
        },
      },
    },
  };
};
