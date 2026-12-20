import { z } from "zod/v4";

import { isCursor } from "../cursor";

/*
 * B-13: a cursor that does not decode and a non-integer `perPage` are 422s
 * like any other bad input. Checked by refinements only, so the documented
 * schema stays as it is (`perPage` is a `number`, no `.int()`). An empty
 * cursor still means the first page.
 */

export const paginationSchema = z.object({
  cursor: z
    .string()
    .refine((cursor) => cursor === "" || isCursor(cursor), "Invalid cursor")
    .meta({
      id: "pagination-cursor",
      description: "The cursor to paginate by.",
    })
    .optional(),
  cursorDirection: z
    .enum(["forward", "backward"])
    .meta({
      id: "pagination-cursor-direction",
      description: "The direction to paginate by.",
    })
    .default("forward"),
  perPage: z.coerce
    .number()
    .meta({
      id: "pagination-per-page",
      description: "The number of records to return per page.",
    })
    .min(1)
    .max(100)
    // after min/max, so a value they reject keeps their message
    .superRefine((perPage, ctx) => {
      if (!Number.isInteger(perPage)) {
        // the issue zod's `.int()` raises
        ctx.addIssue({ code: "invalid_type", expected: "int", input: perPage });
      }
    })
    .optional()
    .default(30),
});
