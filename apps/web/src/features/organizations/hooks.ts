"use client";

import type { orpcClient } from "@/lib/orpc";
import type { InferClientOutputs } from "@orpc/client";
import { useParams } from "@/lib/navigation";
import { useORPC } from "@/lib/orpc-provider";
import { organizationQuery } from "@/lib/orpc-query";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type Outputs = InferClientOutputs<
  typeof orpcClient
>["internal"]["organizations"];

/** The organizations the user belongs to (the org switcher). */
export type OrganizationListItem = Outputs["list"][number];

export type OrganizationMembers = Outputs["members"];

/** The organization of the URL's `[slug]`, with the user's role in it. */
export function useOrganization() {
  const params = useParams();
  const slug = params.slug as string;

  const orpc = useORPC();
  const { data, isLoading, error } = useQuery(
    orpc.internal.organizations.getBySlug.queryOptions({
      input: { orgSlug: slug },
      enabled: !!slug,
      staleTime: Infinity,
      refetchOnWindowFocus: true,
      refetchOnMount: false,
    }),
  );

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

export function useOrganizationMembers(organizationId: string) {
  const orpc = useORPC();
  const members = orpc.internal.organizations.members;
  return useQuery(
    members.queryOptions(organizationQuery(members, organizationId)),
  );
}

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
