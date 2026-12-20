import type { Stripe } from "@agentset/stripe";
import { stripe } from "@agentset/stripe";
import { DEPLOYMENT_REGION, logError } from "@agentset/utils";

import type { BillingOrganization } from "./organization";
import { billingPageUrl, requireStripeCustomer } from "./organization";

/**
 * What the dashboard shows of a payment method: its kind and the last
 * digits, never the full Stripe object (billing details, fingerprints).
 */
const toPaymentMethod = (method: Stripe.PaymentMethod) => ({
  id: method.id,
  type: method.type,
  card: method.card
    ? { brand: method.card.brand, last4: method.card.last4 }
    : null,
  us_bank_account: method.us_bank_account
    ? { last4: method.us_bank_account.last4 }
    : null,
  link: method.link ? { email: method.link.email } : null,
});

export type PaymentMethod = ReturnType<typeof toPaymentMethod>;

/**
 * The Stripe customer's payment methods, a bank account (ACH) first; 400
 * without a customer, none when Stripe fails (logged).
 */
export const listPaymentMethods = async (
  organization: BillingOrganization,
): Promise<PaymentMethod[]> => {
  const customer = requireStripeCustomer(organization);
  try {
    const { data } = await stripe.paymentMethods.list({ customer });
    const ach = data.find((method) => method.type === "us_bank_account");
    return [
      ...(ach ? [ach] : []),
      ...data.filter((method) => method.id !== ach?.id),
    ].map(toPaymentMethod);
  } catch (error) {
    logError("Failed to list Stripe payment methods", error);
    return [];
  }
};

/**
 * Where to add a payment method (its URL): a setup Checkout for `method`,
 * else the portal's payment method update. 400 without a customer.
 */
export const createPaymentMethodUrl = async ({
  organization,
  method,
  appBaseUrl,
}: {
  organization: BillingOrganization;
  method: "card" | "us_bank_account" | undefined;
  appBaseUrl: string;
}) => {
  const customer = requireStripeCustomer(organization);
  const billingPage = billingPageUrl(appBaseUrl, organization);

  if (!method) {
    const { url } = await stripe.billingPortal.sessions.create({
      customer,
      return_url: billingPage,
      flow_data: { type: "payment_method_update" },
    });
    return url;
  }

  const { url } = await stripe.checkout.sessions.create({
    mode: "setup",
    customer,
    payment_method_types: [method],
    success_url: billingPage,
    cancel_url: billingPage,
    // the region lets each region's webhook skip the other's events
    metadata: { region: DEPLOYMENT_REGION },
  });
  return url;
};
