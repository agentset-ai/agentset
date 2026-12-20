import { createFileRoute } from "@tanstack/react-router";

import { notFoundResponse } from "@agentset/api/orpc/legacy/errors";

/**
 * Every `/api/*` path no other server route serves, and so every unknown
 * API host path (rewritten under `/api`), bare `/api` included: the JSON
 * `not_found` envelope (M-1) instead of the app router's 406/HTML. HEAD
 * bodies are dropped by the server.
 */
export const Route = createFileRoute("/api/$")({
  server: { handlers: { ANY: () => notFoundResponse() } },
});
