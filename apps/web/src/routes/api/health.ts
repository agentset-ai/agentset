import { healthCheck } from "@/lib/health";
import { getOnlyHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/health")({
  server: { handlers: getOnlyHandlers(() => healthCheck()) },
});
