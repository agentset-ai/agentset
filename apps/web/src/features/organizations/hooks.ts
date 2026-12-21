"use client";

import type { orpcClient, ORPCUtils } from "@/lib/orpc";
import type { InferClientOutputs } from "@orpc/client";
import type { QueryClient } from "@tanstack/react-query";
import { useParams } from "@/lib/navigation";
// route loaders run outside React, without useORPC()
import { orpc as loaderOrpc } from "@/lib/orpc";
import { useORPC } from "@/lib/orpc-provider";
import { organizationQuery } from "@/lib/orpc-query";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type Outputs = InferClientOutputs<
  typeof orpcClient
>["internal"]["organizations"];

/** The organizations the user belongs to (the org switcher). */
export type OrganizationListItem = Outputs["list"][number];

export type OrganizationMembers = Outputs["members"];

const organizationOptions = (orpc: ORPCUtils, slug: string) =>
  orpc.internal.organizations.getBySlug.queryOptions({
    input: { orgSlug: slug },
    enabled: !!slug,
    staleTime: Infinity,
    refetchOnWindowFocus: true,
    refetchOnMount: false,
  });

/** The organization of the URL's `[slug]`, with the user's role in it. */
export function useOrganization() {
  const params = useParams();
  const slug = params.slug as string;

  const orpc = useORPC();
  const { data, isLoading, error } = useQuery(organizationOptions(orpc, slug));

  return {
    /**
     * We do a null assertion here because when this hook is used inside <DashboardPageWrapper>
     * it's guaranteed that the namespace is loaded.
     *
     * However, in places outside of it, we need to check for loading state ourselves (like the sidebar).
     */
    ...data!,
    isLoading: isLoading || !data || !!error,
    error,
  };
}

/**
 * Route loaders: `useOrganization()`'s query for `slug`, from the cache or
 * fetched; undefined when the call fails, which the page then shows
 * (DashboardPageWrapper's not-found).
 */
export const ensureOrganization = (queryClient: QueryClient, slug: string) =>
  queryClient
    .ensureQueryData(organizationOptions(loaderOrpc, slug))
    .catch(() => undefined);

/** Refetches the organization of `slug` (after a rename). */
export function useInvalidateOrganization() {
  const orpc = useORPC();
  const queryClient = useQueryClient();
  return (slug: string) =>
    queryClient.invalidateQueries({
      queryKey: orpc.internal.organizations.getBySlug.queryKey({
        input: { orgSlug: slug },
      }),
    });
}

export function useOrganizations() {
  const orpc = useORPC();
  return useQuery(orpc.internal.organizations.list.queryOptions());
}

const membersOptions = (orpc: ORPCUtils, organizationId: string) => {
  const members = orpc.internal.organizations.members;
  return members.queryOptions(organizationQuery(members, organizationId));
};

export function useOrganizationMembers(organizationId: string) {
  const orpc = useORPC();
  return useQuery(membersOptions(orpc, organizationId));
}

/** Route loaders: starts `useOrganizationMembers()`'s query. */
export const prefetchOrganizationMembers = (
  queryClient: QueryClient,
  organizationId: string,
) => queryClient.prefetchQuery(membersOptions(loaderOrpc, organizationId));

/** Optimistic edits of the members query, then a refetch. */
export function useOrganizationMembersCache(organizationId: string) {
  const orpc = useORPC();
  const queryClient = useQueryClient();
  const members = orpc.internal.organizations.members;
  const { queryKey } = organizationQuery(members, organizationId);
  return {
    update: (
      updater: (old: OrganizationMembers) => OrganizationMembers,
    ): void => {
      queryClient.setQueryData(queryKey, (old) => (old ? updater(old) : old));
    },
    invalidate: () => queryClient.invalidateQueries({ queryKey }),
  };
}

export function useDeleteOrganization(
  organizationId: string,
  {
    onSuccess,
    onError,
  }: { onSuccess: () => void; onError: (error: { message: string }) => void },
) {
  const orpc = useORPC();
  const { mutate, isPending } = useMutation(
    orpc.internal.organizations.delete.mutationOptions({
      context: { organizationId },
      onSuccess,
      onError,
    }),
  );
  return {
    deleteOrganization: () => mutate(undefined),
    isPending,
  };
}
