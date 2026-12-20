import type { z } from "zod/v4";

import type { paginationSchema } from "@agentset/api-contract/schemas/pagination";
import { decodeCursor, encodeCursor } from "@agentset/api-contract/cursor";
import { Prisma } from "@agentset/db";
import { normalizeId } from "@agentset/utils";

// flip sort helper
const flip = (s: Prisma.SortOrder): Prisma.SortOrder =>
  s === "desc" ? "asc" : "desc";

export function buildCursorWhere(
  cursor: string,
  scanSort: Prisma.SortOrder,
  cursorPrefix: Parameters<typeof normalizeId>[1],
) {
  const operation = scanSort === "desc" ? "lt" : "gt";
  const cursorPayload = decodeCursor(cursor);

  return {
    OR: [
      { createdAt: { [operation]: new Date(cursorPayload.createdAt) } },
      {
        AND: [
          { createdAt: new Date(cursorPayload.createdAt) },
          {
            id: {
              [operation]: cursorPrefix
                ? normalizeId(cursorPayload.id, cursorPrefix)
                : cursorPayload.id,
            },
          },
        ],
      },
    ],
  };
}

export const getPaginationArgs = (
  input: z.infer<typeof paginationSchema>,
  orderInput: { orderBy: string; order: Prisma.SortOrder },
  cursorPrefix: Parameters<typeof normalizeId>[1],
) => {
  // For backward pagination we scan in the opposite direction, then reverse results.
  const scanSort =
    input.cursorDirection === "backward"
      ? flip(orderInput.order)
      : orderInput.order;
  const orderBy = [{ createdAt: scanSort }, { id: scanSort }];

  return {
    ...(input.cursor
      ? {
          where: buildCursorWhere(input.cursor, scanSort, cursorPrefix),
        }
      : {}),
    orderBy,
    take: input.perPage + 1,
  };
};

export const paginateResults = <T extends { id: string; createdAt: Date }>(
  input: z.infer<typeof paginationSchema>,
  results: T[],
) => {
  // `results` are in scan order with one extra row at the far end: drop it
  // first, then flip a backward scan back to the requested `order` (B-7)
  const hasMore = results.length > input.perPage;
  const page = results.slice(0, input.perPage);
  const items = input.cursorDirection === "backward" ? page.reverse() : page;

  // Build cursors from visible edges (always use createdAt+id)
  const first = items[0];
  const last = items[items.length - 1];

  const nextCursor = hasMore && last ? encodeCursor(last) : null;
  const prevCursor = first ? encodeCursor(first) : null;

  return {
    records: items,
    pagination: {
      hasMore,
      nextCursor,
      prevCursor,
    },
  };
};
