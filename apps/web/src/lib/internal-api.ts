import { timingSafeEqual } from "crypto";
import { env } from "@/env.server";

import { INTERNAL_MIDDLEWARE_SECRET_HEADER } from "./middleware/internal-api";

export const isInternalMiddlewareRequest = (req: Request) => {
  const secret = env.INTERNAL_MIDDLEWARE_SECRET;
  const header = req.headers.get(INTERNAL_MIDDLEWARE_SECRET_HEADER);
  if (!secret || !header) return false;

  const expected = Buffer.from(secret);
  const received = Buffer.from(header);

  // timingSafeEqual throws if the byte lengths differ
  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
};
