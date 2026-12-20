import { limiter } from "@/lib/bottleneck";
import { APP_DOMAIN } from "@/lib/constants";

import type { PlanFields } from "@agentset/api/services/billing/stripe-events";
import type { Stripe } from "@agentset/stripe";
import { log } from "@agentset/api/log";
import {
  organizationExists,
  subscribeOrganization,
} from "@agentset/api/services/billing/stripe-events";
import { expireOrganizationCache } from "@agentset/api/services/organizations/cache";
import { sendEmail, UpgradeEmail } from "@agentset/emails";
import { triggerMeterOrgDocuments } from "@agentset/jobs";
import {
  parseEnterprisePlanMetadata,
  planToOrganizationFields,
  stripe,
} from "@agentset/stripe";
import { getPlanFromPriceId } from "@agentset/stripe/plans";
import { capitalize, isEuRegion } from "@agentset/utils";

import { getStripeEventRegion } from "./region";

export async function checkoutSessionCompleted(event: Stripe.Event) {
  const checkoutSession = event.data.object as Stripe.Checkout.Session;

  if (checkoutSession.mode === "setup") {
    return;
  }

  if (
    checkoutSession.client_reference_id === null ||
    checkoutSession.customer === null
  ) {
    // both regions receive untagged events; the US deployment reports them
    if (!isEuRegion || getStripeEventRegion(event) === "eu") {
      await log({
        message: "Missing items in Stripe webhook callback",
        type: "errors",
      });
    }
    return;
  }

  const stripeId =
    typeof checkoutSession.customer === "string"
      ? checkoutSession.customer
      : checkoutSession.customer.id;
  const organizationId = checkoutSession.client_reference_id;

  // the organization may belong to the other region's database
  if (!(await organizationExists(organizationId))) {
    console.log(
      "Organization *`" +
        organizationId +
        "`* not found in Stripe webhook `checkout.session.completed` callback",
    );
    return;
  }

  const subscription = await stripe.subscriptions.retrieve(
    checkoutSession.subscription as string,
  );

  // ignore metered plan
  const items = subscription.items.data;
  const price = items.filter(
    (item) =>
      item.price.recurring?.usage_type !== "metered" &&
      !item.price.recurring?.meter,
  )[0]?.price;
  const priceId = price?.id;
  const period = price?.recurring?.interval === "month" ? "monthly" : "yearly";
  const plan = getPlanFromPriceId(priceId);
  const enterpriseFields = plan
    ? null
    : await parseEnterprisePlanMetadata(items);

  let planName: string;
  let planData: PlanFields;

  if (plan) {
    planName = capitalize(plan.name) as string;
    planData = planToOrganizationFields(plan);
  } else if (enterpriseFields) {
    planName = capitalize(enterpriseFields.plan) as string;
    planData = enterpriseFields;
  } else {
    await log({
      message: `Invalid price ID in checkout.session.completed event: ${priceId}`,
      type: "errors",
    });
    return;
  }

  // when the organization subscribes to a plan, set their stripe customer ID
  // in the database for easy identification in future webhook events, and
  // start a new billing cycle today: pages deleted during the previous cycle
  // stop counting towards the quota
  const organization = await subscribeOrganization({
    organizationId,
    stripeId,
    plan: planData,
  });

  // K5: API keys and namespaces reload with the new plan
  await expireOrganizationCache(organizationId);

  await Promise.allSettled([
    ...organization.members.map(({ user }) =>
      limiter.schedule(() =>
        sendEmail({
          email: user.email,
          replyTo: "contact@agentset.ai",
          subject: `Thank you for upgrading to Agentset ${planName}!`,
          react: UpgradeEmail({
            name: user.name || null,
            email: user.email,
            plan: {
              name: planName,
              features: plan?.features ?? [],
            },
            domain: APP_DOMAIN,
          }),
          variant: "marketing",
        }),
      ),
    ),
    triggerMeterOrgDocuments({
      organizationId,
    }),
    log({
      message: isEuRegion
        ? `🎉 New ${planName} subscriber:
Period: \`${period}\`
Organization: \`${organization.slug}\` (\`${organizationId}\`)
Members: \`${organization.members.length}\``
        : `🎉 New ${planName} subscriber: 
Period: \`${period}\`
Organization: \`${organization.slug}\`
Members: \`${organization.members.map(({ user }) => user.email).join(", ")}\``,
      type: "subscribers",
    }),
  ]);
}
