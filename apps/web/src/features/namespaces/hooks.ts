"use client";

import type { RouterOutputs } from "@/trpc/react";
import { useOrganization } from "@/features/organizations/hooks";
import { useParams } from "@/lib/navigation";
import { trpcClient, useTRPC } from "@/trpc/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  CreateVectorStoreConfig,
  EmbeddingConfig,
} from "@agentset/validation";

/** A namespace as the dashboard lists and shows it. */
export type DashboardNamespace =
  RouterOutputs["namespace"]["getOrgNamespaces"][number];

/** Who the namespace calls act for: the URL's organization. */
interface OrganizationRef {
  id: string;
  slug: string;
}

/** The namespace of the URL's `[slug]/[namespaceSlug]`. */
export function useNamespace() {
  const params = useParams();
  const slug = params.slug as string;
  const namespaceSlug = params.namespaceSlug as string;
  const trpc = useTRPC();
  const org = useOrganization();

  const { data, isLoading, error } = useQuery(
    trpc.namespace.getNamespaceBySlug.queryOptions(
      {
        slug: namespaceSlug,
        orgSlug: slug,
      },
      {
        enabled: !!slug && !!namespaceSlug,
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        refetchOnMount: false,
      },
    ),
  );

  const isLoadingState = isLoading || !data || !!error || org.isLoading;

  return {
    isLoading: isLoadingState,
    error,
    /**
     * We do a null assertion here because when this hook is used inside <DashboardPageWrapper>
     * it's guaranteed that the namespace is loaded.
     *
     * However, in places outside of it, we need to check for loading state ourselves (like the sidebar).
     */
    ...data!,
    organization: org,
    baseUrl: org.slug && data ? `/${org.slug}/${data.slug}` : undefined,
  } as const;
}

/**
 * The organization's ACTIVE namespaces, newest first; waits for the
 * organization to load.
 */
export function useOrganizationNamespaces(organization: OrganizationRef) {
  const trpc = useTRPC();
  return useQuery(
    trpc.namespace.getOrgNamespaces.queryOptions(
      { slug: organization.slug },
      { enabled: !!organization.slug },
    ),
  );
}

/** Optimistic edits of the namespaces list, then a refetch. */
export function useOrganizationNamespacesCache(organization: OrganizationRef) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const queryKey = trpc.namespace.getOrgNamespaces.queryKey({
    slug: organization.slug,
  });
  return {
    update: (
      updater: (old: DashboardNamespace[]) => DashboardNamespace[],
    ): void => {
      queryClient.setQueryData(queryKey, (old) => (old ? updater(old) : old));
    },
    invalidate: () => queryClient.invalidateQueries({ queryKey }),
  };
}

interface CreateNamespaceInput {
  name: string;
  slug: string;
  /** Unset: the managed default. */
  embeddingConfig?: EmbeddingConfig;
  /** Unset: the managed default (US only; EU requires one). */
  vectorStoreConfig?: CreateVectorStoreConfig;
}

export function useCreateNamespace(
  organization: OrganizationRef,
  {
    onSuccess,
    onError,
  }: {
    onSuccess: (namespace: DashboardNamespace) => void;
    onError: (error: { message: string }) => void;
  },
) {
  const trpc = useTRPC();
  const { mutateAsync, isPending } = useMutation(
    trpc.namespace.createNamespace.mutationOptions({ onSuccess, onError }),
  );
  return {
    createNamespace: (input: CreateNamespaceInput) =>
      mutateAsync({ ...input, orgId: organization.id }),
    isPending,
  };
}

export function useCreateDemoNamespace(
  organization: OrganizationRef,
  {
    onSuccess,
    onError,
    onSettled,
  }: {
    onSuccess: (namespace: DashboardNamespace) => void;
    onError: (error: { message: string }) => void;
    onSettled: () => void;
  },
) {
  const trpc = useTRPC();
  const { mutate, isPending } = useMutation(
    trpc.namespace.createDemoNamespace.mutationOptions({
      onSuccess,
      onError,
      onSettled,
    }),
  );
  return {
    createDemoNamespace: (templateId: string) =>
      mutate({ orgId: organization.id, templateId }),
    isPending,
  };
}

export function useDeleteNamespace({
  onSuccess,
  onError,
}: {
  onSuccess: () => void;
  onError: (error: { message: string }) => void;
}) {
  const trpc = useTRPC();
  const { mutate, isPending } = useMutation(
    trpc.namespace.deleteNamespace.mutationOptions({ onSuccess, onError }),
  );
  return {
    deleteNamespace: (namespaceId: string) => mutate({ namespaceId }),
    isPending,
  };
}

/** Whether `slug` names a namespace of the organization (any status). */
export const isNamespaceSlugTaken = ({
  organizationId,
  slug,
}: {
  organizationId: string;
  slug: string;
}) => trpcClient.namespace.checkSlug.query({ orgId: organizationId, slug });

/** Which quick-start steps the namespace (`useNamespace()`) has done. */
export function useOnboardingStatus(
  namespace: ReturnType<typeof useNamespace>,
) {
  const trpc = useTRPC();
  return useQuery(
    trpc.namespace.getOnboardingStatus.queryOptions(
      {
        orgSlug: namespace.organization.slug,
        slug: namespace.slug,
      },
      {
        enabled: !namespace.isLoading,
        refetchOnMount: true,
        refetchOnWindowFocus: true,
      },
    ),
  );
}
