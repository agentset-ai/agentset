"use client";

import type { ComponentProps } from "react";
import { useUpgradePlan } from "@/features/billing/hooks";
import { useOrganization } from "@/hooks/use-organization";
import { logEvent } from "@/lib/analytics";
import { usePathname, useSearchParams } from "@/lib/navigation";
import { getBaseUrl } from "@/lib/utils";
import { toast } from "sonner";

import { getStripe } from "@agentset/stripe/client";
import { SELF_SERVE_PAID_PLANS } from "@agentset/stripe/plans";
import { Button } from "@agentset/ui/button";
import { capitalize } from "@agentset/utils";

export function UpgradePlanButton({
  plan,
  period,
  children,
  ...rest
}: {
  plan: string;
  period: "monthly" | "yearly";
} & Partial<ComponentProps<typeof Button>>) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const organization = useOrganization();

  const { upgrade, isPending } = useUpgradePlan(organization.id, {
    onSuccess: ({ url, sessionId }) => {
      if (url) {
        window.location.assign(url);
      } else if (sessionId) {
        void getStripe().then((stripe) =>
          stripe?.redirectToCheckout({ sessionId }),
        );
      }
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const selectedPlan = (SELF_SERVE_PAID_PLANS.find(
    (p) => p.name.toLowerCase() === plan.toLowerCase(),
  ) ?? SELF_SERVE_PAID_PLANS[0])!;

  const queryString = searchParams.toString();
  const isCurrentPlan = organization.plan === selectedPlan.name.toLowerCase();

  const onClick = () => {
    logEvent(
      "billing_upgrade_clicked",
      {
        organizationId: organization.id,
        plan,
        period,
      },
      { sendInstantly: true },
    );

    upgrade({
      plan: plan as "free" | "pro",
      period,
      baseUrl: `${getBaseUrl()}${pathname}${queryString.length > 0 ? `?${queryString}` : ""}`,
    });
  };

  return (
    <Button
      isLoading={isPending}
      disabled={isCurrentPlan}
      onClick={onClick}
      {...rest}
    >
      {children ||
        (isCurrentPlan
          ? "Your current plan"
          : organization.plan === "free"
            ? `Get started with ${selectedPlan.name} ${capitalize(period)}`
            : `Switch to ${selectedPlan.name} ${capitalize(period)}`)}
    </Button>
  );
}
