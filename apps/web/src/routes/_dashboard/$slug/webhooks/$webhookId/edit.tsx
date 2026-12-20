import EditWebhookPage from "@/features/webhooks/components/edit-webhook-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_dashboard/$slug/webhooks/$webhookId/edit",
)({
  component: EditWebhookPage,
});
