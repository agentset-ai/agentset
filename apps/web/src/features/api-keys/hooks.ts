"use client";

import type { orpcClient, ORPCUtils } from "@/lib/orpc";
import type { InferClientOutputs } from "@orpc/client";
import type { QueryClient } from "@tanstack/react-query";
// route loaders run outside React, without useORPC()
import { orpc as loaderOrpc } from "@/lib/orpc";
import { useORPC } from "@/lib/orpc-provider";
import { organizationQuery } from "@/lib/orpc-query";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type Outputs = InferClientOutputs<typeof orpcClient>["internal"]["apiKeys"];

/** A key as the list shows it: never the key itself. */
export type ApiKeyListItem = Outputs["list"][number];

/** The created key, with the key itself (shown once). */
export type CreatedApiKey = Outputs["create"];

const apiKeysOptions = (orpc: ORPCUtils, organizationId: string) => {
  const list = orpc.internal.apiKeys.list;
  return list.queryOptions(organizationQuery(list, organizationId));
};

/** The organization's API keys (admins only). */
export function useApiKeys(organizationId: string) {
  const orpc = useORPC();
  return useQuery(apiKeysOptions(orpc, organizationId));
}

/** Route loaders: starts `useApiKeys()`'s query (admins only). */
export const prefetchApiKeys = (
  queryClient: QueryClient,
  organizationId: string,
) => queryClient.prefetchQuery(apiKeysOptions(loaderOrpc, organizationId));

const useApiKeysCache = (organizationId: string) => {
  const orpc = useORPC();
  const queryClient = useQueryClient();
  const { queryKey } = organizationQuery(
    orpc.internal.apiKeys.list,
    organizationId,
  );
  return {
    update: (updater: (old: ApiKeyListItem[]) => ApiKeyListItem[]): void => {
      queryClient.setQueryData(queryKey, (old) => updater(old ?? []));
    },
    invalidate: () => queryClient.invalidateQueries({ queryKey }),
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
  const orpc = useORPC();
  const cache = useApiKeysCache(organizationId);
  const mutation = useMutation(
    orpc.internal.apiKeys.create.mutationOptions({
      context: { organizationId },
      onSuccess: (key) => {
        onSuccess(key);
        // the list never carries the key: refetch it
        void cache.invalidate();
      },
      onError,
    }),
  );
  return {
    ...mutation,
    createApiKey: (input: { label: string; scope: "all" }) =>
      mutation.mutateAsync(input),
  };
}

export function useDeleteApiKey(
  organizationId: string,
  {
    onSuccess,
    onError,
  }: { onSuccess: () => void; onError: (error: { message: string }) => void },
) {
  const orpc = useORPC();
  const cache = useApiKeysCache(organizationId);
  const { mutateAsync, isPending } = useMutation(
    orpc.internal.apiKeys.delete.mutationOptions({
      context: { organizationId },
      onSuccess: (_, { id }) => {
        cache.update((old) => old.filter((key) => key.id !== id));
        void cache.invalidate();
        onSuccess();
      },
      onError,
    }),
  );
  return {
    deleteApiKey: (id: string) => mutateAsync({ id }),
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
  const orpc = useORPC();
  const getDefault = orpc.internal.apiKeys.getDefault;
  return useQuery(
    getDefault.queryOptions({
      ...organizationQuery(getDefault, organization.id),
      enabled: !organization.isLoading,
    }),
  );
}
