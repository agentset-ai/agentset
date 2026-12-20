import type { Envelope } from "@agentset/api-contract";

interface PaginatedOutput {
  data: unknown;
  pagination: {
    nextCursor: string | null;
    prevCursor: string | null;
    hasMore: boolean;
  };
}

/**
 * The legacy success body. RPC callers get the procedure output as is; REST
 * wraps it. There is no bodiless 2xx: the SDKs parse a body on every 2xx.
 */
export function wrapEnvelope(envelope: Envelope | undefined, output: unknown) {
  if (envelope === "paginated") {
    const { data, pagination } = output as PaginatedOutput;
    return {
      success: true,
      data,
      pagination: {
        nextCursor: pagination.nextCursor,
        prevCursor: pagination.prevCursor,
        hasMore: pagination.hasMore,
      },
    };
  }
  return { success: true, data: output };
}
