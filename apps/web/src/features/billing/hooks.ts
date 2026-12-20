"use client";

import type { orpcClient, ORPCUtils } from "@/lib/orpc";
import type { InferClientOutputs } from "@orpc/client";
import type { QueryClient } from "@tanstack/react-query";
// route loaders run outside React, without useORPC()
import { orpc as loaderOrpc } from "@/lib/orpc";
import { useORPC } from "@/lib/orpc-provider";
import { organizationQuery } from "@/lib/orpc-query";
import { useMutation, useQuery } from "@tanstack/react-query";

type Outputs = InferClientOutputs<typeof orpcClient>["internal"]["billing"];

export type Invoice = Outputs["invoices"][number];

/** A payment method's kind and last digits (never Stripe's whole object). */
export type PaymentMethod = Outputs["paymentMethods"][number];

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

const invoicesOptions = (
  orpc: ORPCUtils,
  organization: BillingOrganization,
) => {
  const invoices = orpc.internal.billing.invoices;
  return invoices.queryOptions({
    ...organizationQuery(invoices, organization.id),
    enabled: !!organization.stripeId,
  });
};

/** The organization's paid invoices; none without a Stripe customer. */
export function useInvoices(organization: BillingOrganization) {
  const orpc = useORPC();
  return useQuery(invoicesOptions(orpc, organization));
}

/** Route loaders: starts `useInvoices()`'s query, if it runs. */
export const prefetchInvoices = async (
  queryClient: QueryClient,
  organization: BillingOrganization,
) => {
  if (!organization.stripeId) return;
  await queryClient.prefetchQuery(invoicesOptions(loaderOrpc, organization));
};

const paymentMethodsOptions = (
  orpc: ORPCUtils,
  organization: BillingOrganization,
) => {
  const paymentMethods = orpc.internal.billing.paymentMethods;
  return paymentMethods.queryOptions({
    ...organizationQuery(paymentMethods, organization.id),
    enabled: !!organization.stripeId,
  });
};

/** The Stripe customer's payment methods, bank accounts first. */
export function usePaymentMethods(organization: BillingOrganization) {
  const orpc = useORPC();
  return useQuery(paymentMethodsOptions(orpc, organization));
}

/** Route loaders: starts `usePaymentMethods()`'s query, if it runs. */
export const prefetchPaymentMethods = async (
  queryClient: QueryClient,
  organization: BillingOrganization,
) => {
  if (!organization.stripeId) return;
  await queryClient.prefetchQuery(
    paymentMethodsOptions(loaderOrpc, organization),
  );
};

/** Admins: changes the plan (portal with a subscription, else Checkout). */
export function useUpgradePlan(
  organizationId: string,
  callbacks: Callbacks<UpgradeTarget>,
) {
  const orpc = useORPC();
  const { mutate, isPending } = useMutation(
    orpc.internal.billing.upgrade.mutationOptions({
      context: { organizationId },
      ...callbacks,
    }),
  );
  return {
    upgrade: (input: {
      plan: "free" | "pro";
      period: "monthly" | "yearly";
      /** The page to come back to; anything off the app → the billing page. */
      baseUrl: string;
    }) => mutate(input),
    isPending,
  };
}

/** Admins: the Stripe page that adds or updates payment methods (its URL). */
export function useAddPaymentMethod(
  organizationId: string,
  callbacks: Callbacks<string | null>,
) {
  const orpc = useORPC();
  const { mutate, isPending } = useMutation(
    orpc.internal.billing.addPaymentMethod.mutationOptions({
      context: { organizationId },
      ...callbacks,
    }),
  );
  return {
    addPaymentMethod: (method?: "card" | "us_bank_account") =>
      mutate({ method }),
    isPending,
  };
}

/** Admins: the Stripe portal for the subscription (its URL). */
export function useManageSubscription(
  organizationId: string,
  callbacks: Callbacks<string>,
) {
  const orpc = useORPC();
  const { mutate, isPending } = useMutation(
    orpc.internal.billing.manage.mutationOptions({
      context: { organizationId },
      ...callbacks,
    }),
  );
  return {
    manageSubscription: () => mutate(undefined),
    isPending,
  };
}

/** Admins: the Stripe portal's cancel flow for the subscription (its URL). */
export function useCancelSubscription(
  organizationId: string,
  callbacks: Callbacks<string>,
) {
  const orpc = useORPC();
  const { mutate, isPending } = useMutation(
    orpc.internal.billing.cancel.mutationOptions({
      context: { organizationId },
      ...callbacks,
    }),
  );
  return {
    cancelSubscription: () => mutate(undefined),
    isPending,
  };
}
