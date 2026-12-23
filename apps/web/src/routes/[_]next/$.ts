import { notFoundHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

/**
 * The deleted Next app's build assets (`/_next/*`), still requested by tabs
 * and cached HTML from before the switch to Start: a fast 404 on every host
 * (a passthrough path, so no app-entry redirect, page or hosting lookup
 * first). Kept for those stale clients; can go, together with `_next/` in
 * src/lib/host-rewrite.ts, once that traffic is gone.
 */
export const Route = createFileRoute("/_next/$")({
  server: { handlers: notFoundHandlers },
});
