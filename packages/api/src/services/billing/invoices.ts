import { stripe } from "@agentset/stripe";
import { logError } from "@agentset/utils";

import type { BillingOrganization } from "./organization";

/**
 * The organization's invoices as the invoices page lists them; none
 * without a Stripe customer, or when Stripe fails (logged).
 */
export const listInvoices = async ({ stripeId }: BillingOrganization) => {
  if (!stripeId) return [];

  try {
    const invoices = await stripe.invoices.list({ customer: stripeId });
    return invoices.data.map((invoice) => ({
      id: invoice.id,
      total: invoice.amount_paid,
      createdAt: new Date(invoice.created * 1000),
      description: "Agentset subscription",
      pdfUrl: invoice.invoice_pdf ?? null,
    }));
  } catch (error) {
    logError("Failed to list Stripe invoices", error);
    return [];
  }
};
