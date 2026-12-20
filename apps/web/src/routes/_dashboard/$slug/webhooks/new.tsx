import NewWebhookPage from "@/features/webhooks/components/new-webhook-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_dashboard/$slug/webhooks/new")({
  component: NewWebhookPage,
});
