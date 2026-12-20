import { stripe } from "@agentset/stripe";

import type { BillingOrganization } from "./organization";
import { AgentsetApiError } from "../../errors";
import {
  billingPageUrl,
  requireStripeCustomer,
  stripeRequestError,
} from "./organization";

/** The Stripe portal for the organization's subscription (its URL). */
export const createManagePortalUrl = async ({
  organization,
  appBaseUrl,
}: {
  organization: BillingOrganization;
  appBaseUrl: string;
}) => {
  const customer = requireStripeCustomer(organization);
  const { url } = await stripe.billingPortal.sessions
    .create({ customer, return_url: billingPageUrl(appBaseUrl, organization) })
    .catch((error: unknown) => {
      throw stripeRequestError(error);
    });
  return url;
};

/**
 * The Stripe portal's cancel flow for the organization's active
 * subscription (its URL); 400 without one.
 */
export const createCancelPortalUrl = async ({
  organization,
  appBaseUrl,
}: {
  organization: BillingOrganization;
  appBaseUrl: string;
}) => {
  const customer = requireStripeCustomer(organization);
  const subscription = await stripe.subscriptions
    .list({ customer, status: "active" })
    .then((res) => res.data[0]?.id)
    .catch((error: unknown) => {
      throw stripeRequestError(error);
    });
  if (!subscription) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "No active subscription",
    });
  }

  const { url } = await stripe.billingPortal.sessions
    .create({
      customer,
      return_url: billingPageUrl(appBaseUrl, organization),
      flow_data: {
        type: "subscription_cancel",
        subscription_cancel: { subscription },
      },
    })
    .catch((error: unknown) => {
      throw stripeRequestError(error);
    });
  return url;
};
