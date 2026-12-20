"use client";

import type { RouterOutputs } from "@/trpc/react";
import { useTRPC } from "@/trpc/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

/** A key as the list shows it: never the key itself. */
export type ApiKeyListItem = RouterOutputs["apiKey"]["getApiKeys"][number];

/** The created key, with the key itself (shown once). */
export type CreatedApiKey = RouterOutputs["apiKey"]["createApiKey"];

/** The organization's API keys (admins only). */
export function useApiKeys(organizationId: string) {
  const trpc = useTRPC();
  return useQuery(
    trpc.apiKey.getApiKeys.queryOptions({ orgId: organizationId }),
  );
}

const useApiKeysCache = (organizationId: string) => {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const filter = trpc.apiKey.getApiKeys.queryFilter({ orgId: organizationId });
  return {
    update: (updater: (old: ApiKeyListItem[]) => ApiKeyListItem[]): void => {
      queryClient.setQueryData(filter.queryKey, (old) => updater(old ?? []));
    },
    invalidate: () => queryClient.invalidateQueries(filter),
  };
};

export function useCreateApiKey(
  organizationId: string,
  {
    onSuccess,
    onError,
  }: {
    onSuccess: (key: CreatedApiKey) => void;
    onError: (error: { message: string }) => void;
  },
) {
  const trpc = useTRPC();
  const cache = useApiKeysCache(organizationId);
  const mutation = useMutation(
    trpc.apiKey.createApiKey.mutationOptions({
      onSuccess: (key) => {
        onSuccess(key);
        void cache.invalidate();
      },
      onError,
    }),
  );
  return {
    ...mutation,
    createApiKey: (input: { label: string; scope: "all" }) =>
      mutation.mutateAsync({ ...input, organizationId }),
  };
}

export function useDeleteApiKey(
  organizationId: string,
  {
    onSuccess,
    onError,
  }: { onSuccess: () => void; onError: (error: { message: string }) => void },
) {
  const trpc = useTRPC();
  const cache = useApiKeysCache(organizationId);
  const { mutateAsync, isPending } = useMutation(
    trpc.apiKey.deleteApiKey.mutationOptions({
      onSuccess: (_, { id }) => {
        cache.update((old) => old.filter((key) => key.id !== id));
        void cache.invalidate();
        onSuccess();
      },
      onError,
    }),
  );
  return {
    deleteApiKey: (id: string) => mutateAsync({ orgId: organizationId, id }),
    isPending,
  };
}

/**
 * The organization's default key for the API examples: admins only,
 * null for members.
 */
export function useDefaultApiKey(organization: {
  id: string;
  isLoading: boolean;
}) {
  const trpc = useTRPC();
  return useQuery(
    trpc.apiKey.getDefaultApiKey.queryOptions(
      { orgId: organization.id },
      { enabled: !organization.isLoading },
    ),
  );
}
