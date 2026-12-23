import { notFoundHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

/**
 * `/_proxy/*` paths no proxy serves: a 404 on every host, as Next gave, not
 * the dashboard's `$slug` pages. The PostHog proxy (US) is a Nitro route
 * rule (start-build.ts), applied before Start's handler: a CDN rewrite on
 * Vercel, a route rule handler in the node-server preset.
 */
export const Route = createFileRoute("/_proxy/$")({
  server: { handlers: notFoundHandlers },
});
