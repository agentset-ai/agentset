/**
 * The database side of the Stripe webhook handlers
 * (apps/web/src/lib/stripe-webhook): finding the organization an event is
 * about and storing its plan. Stripe calls, emails and logs stay in the
 * handlers.
 */
import { and, eq, gte } from "drizzle-orm";

import type { OrganizationUpdate } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import {
  decrement,
  organization as organizationTable,
  updateOrThrow,
  webhook as webhookTable,
  whereOf,
} from "@agentset/db/drizzle";

/** The plan fields an event sets (`planToOrganizationFields`, enterprise metadata). */
export type PlanFields = Pick<
  OrganizationUpdate,
  "plan" | "pagesLimit" | "searchLimit" | "apiRatelimit"
>;

/** Members who get billing emails: owners, or owners and admins. */
export type BillingContacts = "owners" | "owners-and-admins";

/** The members' names and emails, as `[{ user: { name, email } }]`. */
const contacts = (who: BillingContacts) => ({
  where: whereOf(
    who === "owners"
      ? { role: "owner" }
      : { OR: [{ role: "owner" }, { role: "admin" }] },
  ),
  columns: {},
  with: { user: { columns: { name: true, email: true } as const } },
});

/**
 * Whether the organization is in this region's database (both regions
 * receive untagged events).
 */
export const organizationExists = async (organizationId: string) =>
  !!(await drizzleDb.query.organization.findFirst({
    where: whereOf({ id: organizationId }),
    columns: { id: true },
  }));

/** The organization of a Stripe customer with its billing contacts, or null. */
export const findCustomerOrganization = async (
  stripeId: string,
  who: BillingContacts,
) =>
  (await drizzleDb.query.organization.findFirst({
    where: whereOf({ stripeId }),
    columns: {
      id: true,
      name: true,
      slug: true,
      plan: true,
      paymentFailedAt: true,
    },
    with: { members: contacts(who) },
  })) ?? null;

/** The organization of a Stripe customer and its plan, or null. */
export const findCustomerPlan = async (stripeId: string) =>
  (await drizzleDb.query.organization.findFirst({
    where: whereOf({ stripeId }),
    columns: { id: true, plan: true },
  })) ?? null;

/**
 * A completed checkout: stores the Stripe customer and the plan and starts a
 * new billing cycle today, so pages deleted during the previous cycle stop
 * counting towards the quota. Returns what the emails and alerts need; a
 * missing organization throws `NotFoundError`.
 */
export const subscribeOrganization = async ({
  organizationId,
  stripeId,
  plan,
}: {
  organizationId: string;
  stripeId: string;
  plan: PlanFields;
}) => {
  const { slug, deletedPages } = await updateOrThrow(
    drizzleDb
      .update(organizationTable)
      .set({
        stripeId,
        billingCycleStart: new Date().getDate(),
        paymentFailedAt: null,
        ...plan,
      })
      .where(eq(organizationTable.id, organizationId))
      .returning({
        slug: organizationTable.slug,
        deletedPages: organizationTable.deletedPages,
      }),
    "Organization not found",
  );

  if (deletedPages > 0) {
    // a port of updateMany: no row matches once another event released
    // the pages (or the organization is gone)
    // ast-grep-ignore: drizzle-r8-returning
    await drizzleDb
      .update(organizationTable)
      .set({
        totalPages: decrement(organizationTable.totalPages, deletedPages),
        deletedPages: decrement(organizationTable.deletedPages, deletedPages),
      })
      .where(
        and(
          eq(organizationTable.id, organizationId),
          gte(organizationTable.deletedPages, deletedPages),
        ),
      );
  }

  const organization = await drizzleDb.query.organization.findFirst({
    where: whereOf({ id: organizationId }),
    columns: {},
    with: { members: contacts("owners-and-admins") },
  });

  return { slug, members: organization?.members ?? [] };
};

/**
 * A changed plan: stores it and clears a failed payment; a free plan also
 * turns the organization's webhooks off. A missing organization throws
 * `NotFoundError`.
 */
export const setOrganizationPlan = async ({
  organizationId,
  plan,
  disableWebhooks,
}: {
  organizationId: string;
  plan: PlanFields;
  disableWebhooks: boolean;
}) => {
  await updateOrThrow(
    drizzleDb
      .update(organizationTable)
      .set({
        paymentFailedAt: null,
        ...plan,
        ...(disableWebhooks && { webhookEnabled: false }),
      })
      .where(eq(organizationTable.id, organizationId))
      .returning({ id: organizationTable.id }),
    "Organization not found",
  );
};

/**
 * A cancelled subscription: back to the free plan, failed payment cleared,
 * webhooks off. A missing organization throws `NotFoundError`.
 */
export const downgradeOrganization = async ({
  organizationId,
  plan,
}: {
  organizationId: string;
  plan: PlanFields;
}) => {
  await updateOrThrow(
    drizzleDb
      .update(organizationTable)
      .set({ ...plan, paymentFailedAt: null, webhookEnabled: false })
      .where(eq(organizationTable.id, organizationId))
      .returning({ id: organizationTable.id }),
    "Organization not found",
  );
};

/** Marks every webhook of the organization disabled now. */
export const disableOrganizationWebhooks = async (organizationId: string) => {
  // a port of updateMany: an organization without webhooks matches no row
  // ast-grep-ignore: drizzle-r8-returning
  await drizzleDb
    .update(webhookTable)
    .set({ disabledAt: new Date() })
    .where(eq(webhookTable.organizationId, organizationId));
};

/**
 * When the organization's last payment failed, or null once it is paid. A
 * missing organization throws `NotFoundError`.
 */
export const setPaymentFailedAt = async (
  organizationId: string,
  paymentFailedAt: Date | null,
) => {
  await updateOrThrow(
    drizzleDb
      .update(organizationTable)
      .set({ paymentFailedAt })
      .where(eq(organizationTable.id, organizationId))
      .returning({ id: organizationTable.id }),
    "Organization not found",
  );
};
