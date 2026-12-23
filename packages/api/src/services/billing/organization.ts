import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

import { AgentsetApiError } from "../../errors";

/** What billing needs of an organization: its slug and Stripe customer. */
export interface BillingOrganization {
  id: string;
  slug: string;
  stripeId: string | null;
}

/** The organization's billing fields (the caller is a member already). */
export const getBillingOrganization = async (
  organizationId: string,
): Promise<BillingOrganization> => {
  const organization = await drizzleDb.query.organization.findFirst({
    where: whereOf({ id: organizationId }),
    columns: { id: true, slug: true, stripeId: true },
  });
  if (!organization) {
    throw new AgentsetApiError({
      code: "not_found",
      message: "Organization not found",
    });
  }
  return organization;
};

/** The organization's Stripe customer; 400 when it has none. */
export const requireStripeCustomer = ({ stripeId }: BillingOrganization) => {
  if (!stripeId) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "No Stripe customer ID",
    });
  }
  return stripeId;
};

/** The billing page of the organization, on the app. */
export const billingPageUrl = (
  appBaseUrl: string,
  { slug }: { slug: string },
) => `${appBaseUrl}/${slug}/billing`;

/**
 * A Stripe return URL the caller asked for, kept only when it is on the
 * app (same origin as `appBaseUrl`); anything else becomes `fallback` (S-7).
 */
export const appReturnUrl = (
  url: string,
  appBaseUrl: string,
  fallback: string,
) =>
  URL.canParse(url) && new URL(url).origin === new URL(appBaseUrl).origin
    ? url
    : fallback;

/**
 * Stripe's message for a failed request, as a 400 (the portal shows why
 * it can't open, e.g. no subscription to manage).
 */
export const stripeRequestError = (error: unknown) => {
  const message = (error as { raw?: { message?: unknown } } | null)?.raw
    ?.message;
  return new AgentsetApiError({
    code: "bad_request",
    message:
      typeof message === "string" ? message : "The billing request failed.",
  });
};
