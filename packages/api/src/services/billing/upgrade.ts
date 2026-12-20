import { stripe } from "@agentset/stripe";
import {
  getStripeEnvironment,
  isProPlan,
  PRO_PLAN_METERED,
} from "@agentset/stripe/plans";
import { DEPLOYMENT_REGION } from "@agentset/utils";

import type { BillingOrganization } from "./organization";
import { appReturnUrl, billingPageUrl } from "./organization";

/** Where the browser goes next: the Stripe portal, or a Checkout session. */
export type UpgradeTarget =
  | { url: string; sessionId?: undefined }
  | { sessionId: string; url?: undefined };

/**
 * Moves the organization to `plan`: with an active subscription, the
 * portal's subscription update; otherwise a new Checkout session (also for
 * a canceled subscription). Stripe sends the browser back to `returnUrl`
 * when it is on the app, else to the billing page (S-7). Sessions and
 * subscriptions carry the region, so each region's Stripe webhook skips
 * the other's events.
 */
export const upgradeSubscription = async ({
  organization,
  user,
  plan,
  period,
  returnUrl,
  appBaseUrl,
}: {
  organization: BillingOrganization;
  user: { id: string; email: string };
  plan: "free" | "pro";
  period: "monthly" | "yearly";
  returnUrl: string;
  appBaseUrl: string;
}): Promise<UpgradeTarget> => {
  const baseUrl = appReturnUrl(
    returnUrl,
    appBaseUrl,
    billingPageUrl(appBaseUrl, organization),
  );

  const planKey = plan.replace(" ", "+");
  const prices = await stripe.prices.list({
    lookup_keys: [`${planKey}_${period}`],
  });
  const priceId = prices.data[0]!.id;

  const activeSubscription = organization.stripeId
    ? await stripe.subscriptions
        .list({ customer: organization.stripeId, status: "active" })
        .then((res) => res.data[0])
    : null;

  if (organization.stripeId && activeSubscription) {
    const { url } = await stripe.billingPortal.sessions.create({
      customer: organization.stripeId,
      return_url: baseUrl,
      flow_data: {
        type: "subscription_update",
        subscription_update: { subscription: activeSubscription.id },
      },
    });
    return { url };
  }

  const session = await stripe.checkout.sessions.create({
    ...(organization.stripeId
      ? {
          customer: organization.stripeId,
          // need to pass this or Stripe will throw an error: https://git.new/kX4fi6B
          customer_update: { name: "auto", address: "auto" },
        }
      : { customer_email: user.email }),
    billing_address_collection: "required",
    success_url: `${appBaseUrl}/${organization.slug}?upgraded=true&plan=${planKey}&period=${period}`,
    cancel_url: baseUrl,
    line_items: [
      { price: priceId, quantity: 1 },
      ...(isProPlan(plan)
        ? [{ price: PRO_PLAN_METERED[period].priceId[getStripeEnvironment()] }]
        : []),
    ],
    allow_promotion_codes: true,
    automatic_tax: { enabled: true },
    tax_id_collection: { enabled: true },
    mode: "subscription",
    client_reference_id: organization.id,
    metadata: { agentsetCustomerId: user.id, region: DEPLOYMENT_REGION },
    subscription_data: { metadata: { region: DEPLOYMENT_REGION } },
  });
  return { sessionId: session.id };
};
