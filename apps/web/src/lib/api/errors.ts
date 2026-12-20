import { NextResponse } from "next/server";

import type { ErrorResponse } from "@agentset/api-contract/errors";
import { handleApiError } from "@agentset/api/errors";

// Temporary shim (L2-03): the code lives in @agentset/api/errors. The Next
// response helper stays with the legacy route handlers.
export * from "@agentset/api/errors";

export function handleAndReturnErrorResponse(
  err: unknown,
  headers?: Record<string, string>,
) {
  const { error, status } = handleApiError(err);
  return NextResponse.json<ErrorResponse>(
    { success: false, error },
    { headers, status },
  );
}
