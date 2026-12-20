"use client";

import type { RouterOutputs } from "@/trpc/react";
import { useTRPC } from "@/trpc/react";
import { useMutation, useQuery } from "@tanstack/react-query";

type Outputs = RouterOutputs["billing"];

export type Invoice = Outputs["invoices"][number];

export type PaymentMethod = Outputs["getPaymentMethods"][number];

/** Where an upgrade leaves for: the Stripe portal, or a Checkout session. */
export type UpgradeTarget = Outputs["upgrade"];

/** The organization a billing query reads: Stripe data needs a customer. */
interface BillingOrganization {
  id: string;
  stripeId: string | null;
}

interface Callbacks<T> {
  onSuccess: (data: T) => void;
  onError: (error: { message: string }) => void;
}

/** The organization's paid invoices; none without a Stripe customer. */
export function useInvoices(organization: BillingOrganization) {
  const trpc = useTRPC();
  return useQuery(
    trpc.billing.invoices.queryOptions(
      { orgId: organization.id },
      { enabled: !!organization.stripeId },
    ),
  );
}

/** The Stripe customer's payment methods, bank accounts first. */
export function usePaymentMethods(organization: BillingOrganization) {
  const trpc = useTRPC();
  return useQuery(
    trpc.billing.getPaymentMethods.queryOptions(
      { orgId: organization.id },
      { enabled: !!organization.stripeId },
    ),
  );
}

/** Admins: changes the plan (portal with a subscription, else Checkout). */
export function useUpgradePlan(
  organizationId: string,
  callbacks: Callbacks<UpgradeTarget>,
) {
  const trpc = useTRPC();
  const { mutate, isPending } = useMutation(
    trpc.billing.upgrade.mutationOptions(callbacks),
  );
  return {
    upgrade: (input: {
      plan: "free" | "pro";
      period: "monthly" | "yearly";
      /** The page to come back to; anything off the app → the billing page. */
      baseUrl: string;
    }) => mutate({ ...input, orgId: organizationId }),
    isPending,
  };
}

/** Admins: the Stripe page that adds or updates payment methods (its URL). */
export function useAddPaymentMethod(
  organizationId: string,
  callbacks: Callbacks<string | null>,
) {
  const trpc = useTRPC();
  const { mutate, isPending } = useMutation(
    trpc.billing.addPaymentMethod.mutationOptions(callbacks),
  );
  return {
    addPaymentMethod: (method?: "card" | "us_bank_account") =>
      mutate({ orgId: organizationId, method }),
    isPending,
  };
}

/** Admins: the Stripe portal for the subscription (its URL). */
export function useManageSubscription(
  organizationId: string,
  callbacks: Callbacks<string>,
) {
  const trpc = useTRPC();
  const { mutate, isPending } = useMutation(
    trpc.billing.manage.mutationOptions(callbacks),
  );
  return {
    manageSubscription: () => mutate({ orgId: organizationId }),
    isPending,
  };
}

/** Admins: the Stripe portal's cancel flow for the subscription (its URL). */
export function useCancelSubscription(
  organizationId: string,
  callbacks: Callbacks<string>,
) {
  const trpc = useTRPC();
  const { mutate, isPending } = useMutation(
    trpc.billing.cancel.mutationOptions(callbacks),
  );
  return {
    cancelSubscription: () => mutate({ orgId: organizationId }),
    isPending,
  };
}
