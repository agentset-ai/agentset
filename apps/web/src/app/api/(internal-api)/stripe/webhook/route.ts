import { handleStripeWebhook } from "@/lib/stripe-webhook/handler";

/** Start serves the same at src/routes/api/stripe/webhook.ts. */
export const POST = handleStripeWebhook;
