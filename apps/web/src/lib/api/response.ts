import type { ErrorResponse } from "@agentset/api-contract/errors";
import { handleApiError } from "@agentset/api/errors";

export const makeApiSuccessResponse = ({
  data,
  status = 200,
  headers,
  pagination,
}: {
  data: unknown;
  status?: number;
  headers?: Record<string, string>;
  pagination?: {
    nextCursor?: string | null;
    prevCursor?: string | null;
    hasMore?: boolean;
  };
}) => {
  return Response.json(
    {
      success: true,
      data,
      ...(pagination
        ? {
            pagination: {
              nextCursor: pagination.nextCursor,
              prevCursor: pagination.prevCursor,
              hasMore: pagination.hasMore,
            },
          }
        : {}),
    },
    { status, headers },
  );
};

/** The API's error envelope for `err`, as the raw routes answer it. */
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
