"use client";

import { DeleteConfirmation } from "@/components/delete-confirmation";
import { useRouter } from "@/lib/navigation";
import { toast } from "sonner";

import { Button } from "@agentset/ui/button";

import { useDeleteOrganization, useOrganization } from "../hooks";

export function DeleteOrgButton() {
  const organization = useOrganization();
  const router = useRouter();
  const { deleteOrganization, isPending } = useDeleteOrganization(
    organization.id,
    {
      onSuccess: () => {
        toast.success("Organization deleted");
        router.push("/");
      },
      onError: (error) => {
        toast.error(error.message || "Failed to delete organization");
      },
    },
  );

  if (!organization.isAdmin) return null;

  return (
    <DeleteConfirmation
      title="Delete Organization"
      description="Are you sure you want to delete this organization? This action cannot be undone."
      confirmText={organization.name}
      onConfirm={deleteOrganization}
      trigger={
        <Button variant="destructive" isLoading={isPending}>
          Delete
        </Button>
      }
    />
  );
}
