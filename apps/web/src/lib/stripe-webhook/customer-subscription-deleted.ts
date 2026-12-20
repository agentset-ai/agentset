import type { Stripe } from "@agentset/stripe";
import { log } from "@agentset/api/log";
import {
  disableOrganizationWebhooks,
  downgradeOrganization,
  findCustomerOrganization,
} from "@agentset/api/services/billing/stripe-events";
import { expireOrganizationCache } from "@agentset/api/services/organizations/cache";
import { planToOrganizationFields, stripe } from "@agentset/stripe";
import { FREE_PLAN } from "@agentset/stripe/plans";
import { webhookCache } from "@agentset/webhooks/server";

import { sendCancellationFeedback, updateOrganizationPlan } from "./utils";

export async function customerSubscriptionDeleted(event: Stripe.Event) {
  const subscriptionDeleted = event.data.object as Stripe.Subscription;

  const stripeId =
    typeof subscriptionDeleted.customer === "string"
      ? subscriptionDeleted.customer
      : subscriptionDeleted.customer.id;

  // If a organization deletes their subscription, reset their usage limit in the database to the free plan limits.
  const organization = await findCustomerOrganization(
    stripeId,
    "owners-and-admins",
  );

  if (!organization) {
    console.log(
      "Organization with Stripe ID *`" +
        stripeId +
        "`* not found in Stripe webhook `customer.subscription.deleted` callback",
    );
    return Response.json({ received: true });
  }

  // Check if the customer has another active subscription
  const { data: activeSubscriptions } = await stripe.subscriptions.list({
    customer: stripeId,
    status: "active",
  });

  if (activeSubscriptions.length > 0) {
    const activeSubscription = activeSubscriptions[0]!;

    await updateOrganizationPlan({
      event: "customer.subscription.deleted",
      organization,
      items: activeSubscription.items.data,
    });

    return Response.json({ received: true });
  }

  await Promise.allSettled([
    downgradeOrganization({
      organizationId: organization.id,
      plan: planToOrganizationFields(FREE_PLAN),
    }),
    // Disable the webhooks
    disableOrganizationWebhooks(organization.id),
    webhookCache.invalidateOrg(organization.id),
    log({
      message:
        ":cry: Organization *`" +
        organization.slug +
        "`* deleted their subscription",
      type: "cron",
    }),
    sendCancellationFeedback({
      owners: organization.members.map(({ user }) => user),
    }),
  ]);

  // K5, after the update: a read in between would cache the old plan
  await expireOrganizationCache(organization.id);
}
