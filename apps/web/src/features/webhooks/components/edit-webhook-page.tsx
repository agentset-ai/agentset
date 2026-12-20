"use client";

import AddEditWebhookForm from "@/components/webhooks/add-edit-webhook-form";
import { useWebhook } from "@/features/webhooks/hooks";
import { useOrganization } from "@/hooks/use-organization";
import { useParams } from "@/lib/navigation";

import { Skeleton } from "@agentset/ui/skeleton";

export default function EditWebhookPage() {
  const params = useParams<{ webhookId: string }>();
  const organization = useOrganization();

  const { data: webhook, isLoading } = useWebhook(
    organization.id,
    params.webhookId,
  );

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-full max-w-md" />
        <Skeleton className="h-10 w-full max-w-md" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!webhook) {
    return (
      <div className="flex flex-col items-center justify-center py-12">
        <p className="text-muted-foreground">Webhook not found</p>
      </div>
    );
  }

  return (
    <AddEditWebhookForm
      organizationId={organization.id}
      organizationSlug={organization.slug}
      webhook={webhook}
    />
  );
}
