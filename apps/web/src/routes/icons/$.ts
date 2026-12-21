import { notFoundHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

/**
 * `/icons/*` paths no file in public/icons serves (the files are served
 * first: Vercel's filesystem, Nitro's static handler): a 404 on every
 * host, as on Next, not the dashboard's `$slug` pages.
 */
export const Route = createFileRoute("/icons/$")({
  server: { handlers: notFoundHandlers },
});
