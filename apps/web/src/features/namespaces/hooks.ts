"use client";

import type { ORPCUtils } from "@/lib/orpc";
import type { InferClientOutputs } from "@orpc/client";
import type { QueryClient } from "@tanstack/react-query";
import { useOrganization } from "@/features/organizations/hooks";
import { useParams } from "@/lib/navigation";
// route loaders run outside React, without useORPC()
import { orpc as loaderOrpc, orpcClient } from "@/lib/orpc";
import { useORPC } from "@/lib/orpc-provider";
import { organizationQuery } from "@/lib/orpc-query";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  CreateVectorStoreConfig,
  EmbeddingConfig,
} from "@agentset/validation";

type Outputs = InferClientOutputs<typeof orpcClient>;

/**
 * A namespace as the dashboard lists and shows it (prefixed ids, masked
 * configs, stats).
 */
export type DashboardNamespace =
  Outputs["internal"]["namespaces"]["listForOrg"][number];

/** A created namespace (the public schema: no stats). */
export type CreatedNamespace = Outputs["public"]["namespaces"]["create"];

/** Who the namespace calls act for: the URL's organization. */
interface OrganizationRef {
  id: string;
  slug: string;
}

interface NamespaceRef {
  orgSlug: string;
  slug: string;
}

/** An organization's namespace by slug, fetched once: `useNamespace()`'s query. */
const namespaceOptions = (orpc: ORPCUtils, input: NamespaceRef) =>
  orpc.internal.namespaces.getBySlug.queryOptions({
    input,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });

/**
 * Loads the namespace `useNamespace()` reads into the query cache (a route
 * loader); rejects when it can't (missing, deleted, not the user's).
 */
export const ensureNamespace = (
  queryClient: QueryClient,
  input: NamespaceRef,
) => queryClient.ensureQueryData(namespaceOptions(loaderOrpc, input));

/** The namespace of the URL's `[slug]/[namespaceSlug]`; missing → `error` (404). */
export function useNamespace() {
  const params = useParams();
  const slug = params.slug as string;
  const namespaceSlug = params.namespaceSlug as string;
  const orpc = useORPC();
  const org = useOrganization();

  const { data, isLoading, error } = useQuery({
    ...namespaceOptions(orpc, { orgSlug: slug, slug: namespaceSlug }),
    enabled: !!slug && !!namespaceSlug,
  });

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
  const orpc = useORPC();
  const list = orpc.internal.namespaces.listForOrg;
  return useQuery(
    list.queryOptions({
      ...organizationQuery(list, organization.id),
      enabled: !!organization.id,
    }),
  );
}

/** Optimistic edits of the namespaces list, then a refetch. */
export function useOrganizationNamespacesCache(organization: OrganizationRef) {
  const orpc = useORPC();
  const queryClient = useQueryClient();
  const { queryKey } = organizationQuery(
    orpc.internal.namespaces.listForOrg,
    organization.id,
  );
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
    onSuccess: (namespace: CreatedNamespace) => void;
    onError: (error: { message: string }) => void;
  },
) {
  const orpc = useORPC();
  const { mutateAsync, isPending } = useMutation(
    orpc.public.namespaces.create.mutationOptions({
      context: { organizationId: organization.id },
      onSuccess,
      onError,
    }),
  );
  return {
    createNamespace: (input: CreateNamespaceInput) => mutateAsync(input),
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
  const orpc = useORPC();
  const { mutate, isPending } = useMutation(
    orpc.internal.namespaces.createDemo.mutationOptions({
      context: { organizationId: organization.id },
      onSuccess,
      onError,
      onSettled,
    }),
  );
  return {
    createDemoNamespace: (templateId: string) => mutate({ templateId }),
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
  const orpc = useORPC();
  const { mutate, isPending } = useMutation(
    orpc.public.namespaces.delete.mutationOptions({ onSuccess, onError }),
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
}) =>
  orpcClient.internal.namespaces.checkSlug(
    { slug },
    { context: { organizationId } },
  );

/** Which quick-start steps the namespace (`useNamespace()`) has done. */
export function useOnboardingStatus(
  namespace: ReturnType<typeof useNamespace>,
) {
  const orpc = useORPC();
  return useQuery(
    orpc.internal.namespaces.onboardingStatus.queryOptions({
      input: { namespaceId: namespace.id },
      enabled: !namespace.isLoading,
      refetchOnMount: true,
      refetchOnWindowFocus: true,
    }),
  );
}
