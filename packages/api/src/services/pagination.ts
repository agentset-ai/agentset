import type { z } from "zod/v4";

import type { paginationSchema } from "@agentset/api-contract/schemas/pagination";
import { decodeCursor, encodeCursor } from "@agentset/api-contract/cursor";
import { normalizeId } from "@agentset/utils";

type SortOrder = "asc" | "desc";

const flip = (s: SortOrder): SortOrder => (s === "desc" ? "asc" : "desc");

/**
 * Rows after the cursor in scan order: an earlier (desc) or later (asc)
 * `createdAt`, or the same one and a further `id`. R2: the equality on the
 * Date is `{ eq }`; RQBv2 drops a Date shorthand without an error.
 */
export function buildCursorWhere(
  cursor: string,
  scanSort: SortOrder,
  cursorPrefix: Parameters<typeof normalizeId>[1],
) {
  const beyond = <T>(value: T) =>
    scanSort === "desc" ? { lt: value } : { gt: value };
  const cursorPayload = decodeCursor(cursor);
  const createdAt = new Date(cursorPayload.createdAt);
  const id = cursorPrefix
    ? normalizeId(cursorPayload.id, cursorPrefix)
    : cursorPayload.id;

  return {
    OR: [
      { createdAt: beyond(createdAt) },
      { AND: [{ createdAt: { eq: createdAt } }, { id: beyond(id) }] },
    ],
  };
}

/**
 * The RQB arguments of one page: `where` is the cursor's condition (`{}`
 * on the first page), to AND with the list's own filters; one row more
 * than `perPage` tells whether there is a next page.
 */
export const getPaginationArgs = (
  input: z.infer<typeof paginationSchema>,
  orderInput: { orderBy: string; order: SortOrder },
  cursorPrefix: Parameters<typeof normalizeId>[1],
) => {
  // For backward pagination we scan in the opposite direction, then reverse results.
  const scanSort =
    input.cursorDirection === "backward"
      ? flip(orderInput.order)
      : orderInput.order;

  return {
    where: input.cursor
      ? buildCursorWhere(input.cursor, scanSort, cursorPrefix)
      : {},
    // key order = ORDER BY order
    orderBy: { createdAt: scanSort, id: scanSort },
    limit: input.perPage + 1,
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
