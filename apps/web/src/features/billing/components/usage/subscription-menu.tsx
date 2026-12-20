"use client";

import { useState } from "react";
import {
  useCancelSubscription,
  useManageSubscription,
} from "@/features/billing/hooks";
import { useOrganization } from "@/hooks/use-organization";
import { CalendarSyncIcon, MoreVerticalIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@agentset/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@agentset/ui/dropdown-menu";

export default function SubscriptionMenu() {
  const [isOpen, setIsOpen] = useState(false);
  const { id } = useOrganization();

  const portal = {
    onSuccess: (portalUrl: string) => {
      window.location.assign(portalUrl);
    },
    onError: (error: { message: string }) => {
      toast.error(error.message);
    },
  };
  const { cancelSubscription, isPending: isCancelling } = useCancelSubscription(
    id,
    portal,
  );
  const { manageSubscription, isPending: isManaging } = useManageSubscription(
    id,
    portal,
  );

  const isLoading = isCancelling || isManaging;

  const openBillingPortal = (cancel: boolean) => {
    setIsOpen(false);

    if (cancel) cancelSubscription();
    else manageSubscription();
  };

  return (
    <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon" variant="ghost" isLoading={isLoading}>
          <MoreVerticalIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        className="w-[--radix-dropdown-menu-trigger-width] min-w-48 rounded-lg"
        side="bottom"
        align="end"
      >
        <DropdownMenuItem onClick={() => openBillingPortal(false)}>
          <CalendarSyncIcon />
          Manage
        </DropdownMenuItem>

        <DropdownMenuItem onClick={() => openBillingPortal(true)}>
          <XIcon />
          Cancel Subscription
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
