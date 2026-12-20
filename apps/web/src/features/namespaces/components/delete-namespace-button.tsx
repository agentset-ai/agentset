"use client";

import { DeleteConfirmation } from "@/components/delete-confirmation";
import { useNamespace } from "@/hooks/use-namespace";
import { useOrganization } from "@/hooks/use-organization";
import { logEvent } from "@/lib/analytics";
import { useRouter } from "@/lib/navigation";
import { toast } from "sonner";

import { Button } from "@agentset/ui/button";
import { normalizeId, sameId } from "@agentset/utils";

import { useDeleteNamespace, useOrganizationNamespacesCache } from "../hooks";

export function DeleteNamespaceButton() {
  const namespace = useNamespace();
  const organization = useOrganization();
  const router = useRouter();
  const namespacesCache = useOrganizationNamespacesCache(organization);

  const { deleteNamespace, isPending } = useDeleteNamespace({
    onSuccess: () => {
      logEvent("namespace_deleted", {
        id: normalizeId(namespace.id, "ns_"),
        name: namespace.name,
        organizationId: organization.id,
      });
      toast.success("Namespace deleted");
      namespacesCache.update((old) =>
        old.filter((ns) => !sameId(ns.id, namespace.id)),
      );
      void namespacesCache.invalidate();
      router.push(`/${organization.slug}`);
    },
    onError: (error) => {
      toast.error(error.message || "Failed to delete namespace");
    },
  });

  if (!organization.isAdmin) return null;

  return (
    <DeleteConfirmation
      title="Delete Namespace"
      description="Are you sure you want to delete this namespace? This action cannot be undone."
      confirmText={namespace.name}
      onConfirm={() => deleteNamespace(namespace.id)}
      trigger={
        <Button variant="destructive" isLoading={isPending}>
          Delete
        </Button>
      }
    />
  );
}
