import { notFoundHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

/**
 * Next's build assets (`/_next/*`), still loaded by tabs opened before the
 * switch to Start: a fast 404 on every host (a passthrough path, so no
 * app-entry redirect, page or hosting lookup first). Remove with Next,
 * together with `_next/` in src/lib/host-rewrite.ts.
 */
export const Route = createFileRoute("/_next/$")({
  server: { handlers: notFoundHandlers },
});
