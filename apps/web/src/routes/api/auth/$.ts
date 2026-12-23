import { handleAuthRequest } from "@/lib/auth";
import { methodHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

/**
 * better-auth on every host (app hosts, hosting custom domains), each
 * request through an auth instance for its host (`baseURL` and trusted
 * origin per host, `handleAuthRequest` in lib/auth.ts).
 */
const handle = ({ request }: { request: Request }) =>
  handleAuthRequest(request);

export const Route = createFileRoute("/api/auth/$")({
  server: { handlers: methodHandlers({ GET: handle, POST: handle }) },
});
