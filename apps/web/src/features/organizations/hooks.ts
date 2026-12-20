"use client";

import type { RouterOutputs } from "@/trpc/react";
import { useParams } from "@/lib/navigation";
import { useTRPC } from "@/trpc/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

/** The organizations the user belongs to (the org switcher). */
export type OrganizationListItem = RouterOutputs["organization"]["all"][number];

export type OrganizationMembers = NonNullable<
  RouterOutputs["organization"]["members"]
>;

/** The organization of the URL's `[slug]`, with the user's role in it. */
export function useOrganization() {
  const params = useParams();
  const slug = params.slug as string;

  const trpc = useTRPC();
  const { data, isLoading, error } = useQuery(
    trpc.organization.getBySlug.queryOptions(
      { slug },
      {
        enabled: !!slug,
        staleTime: Infinity,
        refetchOnWindowFocus: true,
        refetchOnMount: false,
      },
    ),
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
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  return (slug: string) =>
    queryClient.invalidateQueries(
      trpc.organization.getBySlug.queryFilter({ slug }),
    );
}

export function useOrganizations() {
  const trpc = useTRPC();
  return useQuery(trpc.organization.all.queryOptions());
}

export function useOrganizationMembers(organizationId: string) {
  const trpc = useTRPC();
  return useQuery(trpc.organization.members.queryOptions({ organizationId }));
}

/** Optimistic edits of the members query, then a refetch. */
export function useOrganizationMembersCache(organizationId: string) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const filter = trpc.organization.members.queryFilter({ organizationId });
  return {
    update: (
      updater: (old: OrganizationMembers) => OrganizationMembers,
    ): void => {
      queryClient.setQueryData(filter.queryKey, (old) =>
        old ? updater(old) : old,
      );
    },
    invalidate: () => queryClient.invalidateQueries(filter),
  };
}

export function useDeleteOrganization(
  organizationId: string,
  {
    onSuccess,
    onError,
  }: { onSuccess: () => void; onError: (error: { message: string }) => void },
) {
  const trpc = useTRPC();
  const { mutate, isPending } = useMutation(
    trpc.organization.delete.mutationOptions({ onSuccess, onError }),
  );
  return {
    deleteOrganization: () => mutate({ organizationId }),
    isPending,
  };
}
