import { z } from "zod/v4";

import type { BaseContext } from "../../orpc/context";
import { AgentsetApiError } from "../../errors";
import { internal, sessionUser } from "../../orpc/internal";
import { listInvoices } from "../../services/billing/invoices";
import { getBillingOrganization } from "../../services/billing/organization";
import {
  createPaymentMethodUrl,
  listPaymentMethods,
} from "../../services/billing/payment-methods";
import {
  createCancelPortalUrl,
  createManagePortalUrl,
} from "../../services/billing/portal";
import { upgradeSubscription } from "../../services/billing/upgrade";

/** The app URL Stripe sends the browser back to (the RPC mount sets it). */
const requireAppBaseUrl = ({ appBaseUrl }: Pick<BaseContext, "appBaseUrl">) => {
  if (!appBaseUrl) {
    throw new AgentsetApiError({
      code: "internal_server_error",
      message: "Billing is not available here.",
    });
  }
  return appBaseUrl;
};

/**
 * I14: moves the organization to a plan: the Stripe portal's URL, or a
 * Checkout session id. `baseUrl` (where Stripe returns) must be on the
 * app, else the billing page is used (S-7).
 */
const upgrade = internal
  .meta({ minRole: "admin" })
  .input(
    z.object({
      plan: z.enum(["free", "pro"]),
      period: z.enum(["monthly", "yearly"]),
      baseUrl: z.string(),
    }),
  )
  .handler(async ({ input, context }) => {
    const user = sessionUser(context);
    return upgradeSubscription({
      organization: await getBillingOrganization(context.organization.id),
      user: { id: user.id, email: user.email },
      plan: input.plan,
      period: input.period,
      returnUrl: input.baseUrl,
      appBaseUrl: requireAppBaseUrl(context),
    });
  });

/** I15: the organization's invoices (none without a Stripe customer). */
const invoices = internal.handler(async ({ context }) =>
  listInvoices(await getBillingOrganization(context.organization.id)),
);

/** I16: the Stripe portal for the subscription (its URL). */
const manage = internal
  .meta({ minRole: "admin" })
  .handler(async ({ context }) =>
    createManagePortalUrl({
      organization: await getBillingOrganization(context.organization.id),
      appBaseUrl: requireAppBaseUrl(context),
    }),
  );

/** I17: the payment methods, kind and last digits only. */
const paymentMethods = internal.handler(async ({ context }) =>
  listPaymentMethods(await getBillingOrganization(context.organization.id)),
);

/** I18: where to add a payment method (its URL). */
const addPaymentMethod = internal
  .meta({ minRole: "admin" })
  .input(z.object({ method: z.enum(["card", "us_bank_account"]).optional() }))
  .handler(async ({ input, context }) =>
    createPaymentMethodUrl({
      organization: await getBillingOrganization(context.organization.id),
      method: input.method,
      appBaseUrl: requireAppBaseUrl(context),
    }),
  );

/** I19: the Stripe portal's cancel flow (its URL). */
const cancel = internal
  .meta({ minRole: "admin" })
  .handler(async ({ context }) =>
    createCancelPortalUrl({
      organization: await getBillingOrganization(context.organization.id),
      appBaseUrl: requireAppBaseUrl(context),
    }),
  );

export const billing = {
  upgrade,
  invoices,
  manage,
  paymentMethods,
  addPaymentMethod,
  cancel,
};
