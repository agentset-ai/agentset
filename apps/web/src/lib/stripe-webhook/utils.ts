import type { PlanFields } from "@agentset/api/services/billing/stripe-events";
import type { Organization } from "@agentset/db/types";
import type { Stripe } from "@agentset/stripe";
import { log } from "@agentset/api/log";
import {
  disableOrganizationWebhooks,
  setOrganizationPlan,
  setPaymentFailedAt,
} from "@agentset/api/services/billing/stripe-events";
import { expireOrganizationCache } from "@agentset/api/services/organizations/cache";
import { sendEmail } from "@agentset/emails";
import {
  parseEnterprisePlanMetadata,
  planToOrganizationFields,
} from "@agentset/stripe";
import { getPlanFromPriceId } from "@agentset/stripe/plans";
import { webhookCache } from "@agentset/webhooks/server";

const cancellationReasonMap = {
  customer_service: "you had a bad experience with our customer service",
  low_quality: "the product didn't meet your expectations",
  missing_features: "you were expecting more features",
  switched_service: "you switched to a different service",
  too_complex: "the product was too complex",
  too_expensive: "the product was too expensive",
  unused: "you didn't use the product",
} satisfies Partial<
  Record<Stripe.Subscription.CancellationDetails.Feedback, string>
>;

export async function sendCancellationFeedback({
  owners,
  reason,
}: {
  owners: {
    name: string | null;
    email: string;
  }[];
  reason?: Stripe.Subscription.CancellationDetails.Feedback | null;
}) {
  const reasonText = reason
    ? cancellationReasonMap[reason as keyof typeof cancellationReasonMap]
    : "";

  return await Promise.all(
    owners.map(
      (owner) =>
        owner.email &&
        sendEmail({
          email: owner.email,
          from: "Abdellatif <contact@agentset.ai>",
          replyTo: "contact@agentset.ai",
          subject: "Feedback for Agentset?",
          text: `Hey ${owner.name ? owner.name.split(" ")[0] : "there"}!\n\nSaw you canceled your Agentset subscription${reasonText ? ` and mentioned that ${reasonText}` : ""} – do you mind sharing if there's anything we could've done better on our side?\n\nWe're always looking to improve our product offering so any feedback would be greatly appreciated.\n\nAbdellatif\nCo-founder, Agentset`,
        }),
    ),
  );
}

export async function updateOrganizationPlan({
  event,
  organization,
  items,
}: {
  event: string;
  organization: Pick<Organization, "id" | "plan" | "paymentFailedAt">;
  items: Stripe.SubscriptionItem[];
}) {
  // ignore metered plan
  const priceId = items.filter(
    (item) =>
      item.price.recurring?.usage_type !== "metered" &&
      !item.price.recurring?.meter,
  )[0]?.price.id;

  const newPlan = getPlanFromPriceId(priceId);
  const enterpriseFields = newPlan
    ? null
    : await parseEnterprisePlanMetadata(items);

  let newPlanName: string;
  let planData: PlanFields;

  if (newPlan) {
    newPlanName = newPlan.name.toLowerCase();
    planData = planToOrganizationFields(newPlan);
  } else if (enterpriseFields) {
    newPlanName = enterpriseFields.plan.toLowerCase();
    planData = enterpriseFields;
  } else {
    await log({
      message: `Invalid price ID in ${event} event: ${priceId}`,
      type: "errors",
    });
    return;
  }

  const shouldDisableWebhooks = newPlanName === "free";

  if (organization.plan !== newPlanName) {
    await setOrganizationPlan({
      organizationId: organization.id,
      plan: planData,
      disableWebhooks: shouldDisableWebhooks,
    });

    // K5: API keys and namespaces reload with the new plan
    await expireOrganizationCache(organization.id);

    // Disable the webhooks if the new plan does not support webhooks
    if (shouldDisableWebhooks) {
      await disableOrganizationWebhooks(organization.id);

      await webhookCache.invalidateOrg(organization.id);
    }
  } else if (organization.paymentFailedAt) {
    await setPaymentFailedAt(organization.id, null);
  }
}
