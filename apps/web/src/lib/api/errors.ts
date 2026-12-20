import type { ErrorResponse } from "@agentset/api-contract/errors";
import { handleApiError } from "@agentset/api/errors";

// Temporary shim (L2-03): the code lives in @agentset/api/errors. The
// response helper stays with the raw route handlers (lib/api/routes).
export * from "@agentset/api/errors";

export function handleAndReturnErrorResponse(
  err: unknown,
  headers?: Record<string, string>,
) {
  const { error, status } = handleApiError(err);
  return Response.json({ success: false, error } satisfies ErrorResponse, {
    headers,
    status,
  });
}
