import type { Stripe } from "@agentset/stripe";
import { findCustomerOrganization } from "@agentset/api/services/billing/stripe-events";

import { sendCancellationFeedback, updateOrganizationPlan } from "./utils";

export async function customerSubscriptionUpdated(event: Stripe.Event) {
  const subscriptionUpdated = event.data.object as Stripe.Subscription;

  const stripeId =
    typeof subscriptionUpdated.customer === "string"
      ? subscriptionUpdated.customer
      : subscriptionUpdated.customer.id;

  const organization = await findCustomerOrganization(
    stripeId,
    "owners-and-admins",
  );

  if (!organization) {
    console.log(
      "Organization with Stripe ID *`" +
        stripeId +
        "`* not found in Stripe webhook `customer.subscription.updated` callback",
    );
    return Response.json({ received: true });
  }

  await updateOrganizationPlan({
    event: "customer.subscription.updated",
    organization,
    items: subscriptionUpdated.items.data,
  });

  const subscriptionCanceled =
    subscriptionUpdated.status === "active" &&
    subscriptionUpdated.cancel_at_period_end;

  if (subscriptionCanceled) {
    const owners = organization.members.map(({ user }) => user);
    const cancelReason = subscriptionUpdated.cancellation_details?.feedback;

    await sendCancellationFeedback({
      owners,
      reason: cancelReason,
    });
  }
}
