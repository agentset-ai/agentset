import { APP_DOMAIN } from "@/lib/constants";

import type { Stripe } from "@agentset/stripe";
import {
  findCustomerOrganization,
  setPaymentFailedAt,
} from "@agentset/api/services/billing/stripe-events";
import { FailedPayment, sendEmail } from "@agentset/emails";

export async function invoicePaymentFailed(event: Stripe.Event) {
  const {
    customer: stripeId,
    attempt_count: attemptCount,
    amount_due: amountDue,
  } = event.data.object as Stripe.Invoice;

  if (!stripeId) {
    console.log(
      "Invoice with Stripe ID *`" +
        stripeId +
        "`* not found in invoice.payment_failed event",
    );
    return;
  }

  const stripeIdString = typeof stripeId === "string" ? stripeId : stripeId.id;

  const organization = await findCustomerOrganization(stripeIdString, "owners");

  if (!organization) {
    console.log(
      "Organization with Stripe ID *`" +
        stripeIdString +
        "`* not found in invoice.payment_failed event",
    );
    return;
  }

  await Promise.allSettled([
    setPaymentFailedAt(organization.id, new Date()),
    ...organization.members.map(({ user }) =>
      sendEmail({
        email: user.email,
        subject: `${
          attemptCount == 2
            ? "2nd notice: "
            : attemptCount == 3
              ? "3rd notice: "
              : ""
        }Your payment for Agentset.ai failed`,
        react: FailedPayment({
          attemptCount,
          amountDue,
          user,
          organization,
          domain: APP_DOMAIN,
        }),
        variant: "notifications",
      }),
    ),
  ]);
}
