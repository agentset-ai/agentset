import type { Stripe } from "@agentset/stripe";
import { findCustomerPlan } from "@agentset/api/services/billing/stripe-events";
import { triggerMeterOrgDocuments } from "@agentset/jobs";
import { isFreePlan } from "@agentset/stripe/plans";

export async function invoicePaymentSucceeded(event: Stripe.Event) {
  const invoice = event.data.object as Stripe.Invoice;

  // Only handle subscription renewals, not first checkout
  if (invoice.billing_reason !== "subscription_cycle") return;

  const stripeId =
    typeof invoice.customer === "string"
      ? invoice.customer
      : invoice.customer?.id;

  if (!stripeId) return;

  const organization = await findCustomerPlan(stripeId);

  if (!organization || isFreePlan(organization.plan)) return;

  await triggerMeterOrgDocuments({ organizationId: organization.id });
}
