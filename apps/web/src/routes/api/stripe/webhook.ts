import { methodHandlers } from "@/lib/start/server-routes";
import { handleStripeWebhook } from "@/lib/stripe-webhook/handler";
import { createFileRoute } from "@tanstack/react-router";

/**
 * Stripe events (lib/stripe-webhook/handler.ts): the raw request reaches the
 * handler untouched, which verifies the signature against the body text.
 */
export const Route = createFileRoute("/api/stripe/webhook")({
  server: {
    handlers: methodHandlers({
      POST: ({ request }) => handleStripeWebhook(request),
    }),
  },
});
