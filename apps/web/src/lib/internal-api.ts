import { timingSafeEqual } from "node:crypto";
import { env } from "@/env.server";

// Compat for the previous deployment's proxy (EU Skew Protection keeps it up
// to 12 h); only the /api/middleware/* routes use this. Delete with
// INTERNAL_MIDDLEWARE_SECRET once both regions have run this release > 12 h.

// the header the previous proxy sends the secret in
const INTERNAL_MIDDLEWARE_SECRET_HEADER = "x-agentset-middleware-secret";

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
