"use client";

import type { RouterOutputs } from "@/trpc/react";
import type { z } from "zod/v4";
import { useNamespace } from "@/hooks/use-namespace";
import { useTRPC } from "@/trpc/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { updateHostingSchema } from "@agentset/api-contract/schemas/hosting";

interface Callbacks<T = void> {
  onSuccess: (result: T) => void;
  onError: (error: { message: string }) => void;
}

/** The namespace's hosting configuration, as the dashboard shows it. */
export type HostingData = NonNullable<RouterOutputs["hosting"]["get"]>;

type UpdateHostingInput = z.input<typeof updateHostingSchema>;

/** The hosting of the namespace (`useNamespace()`); `data` null when not enabled. */
export function useHosting() {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const { data, isLoading } = useQuery(
    trpc.hosting.get.queryOptions({ namespaceId: namespace.id }),
  );
  return { data: data ?? null, isLoading };
}

/** Enables hosting for the namespace (admins); the hosting query gets it. */
export function useEnableHosting({ onSuccess, onError }: Callbacks) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { mutate, isPending } = useMutation(
    trpc.hosting.enable.mutationOptions({
      onSuccess: (hosting) => {
        queryClient.setQueryData(
          trpc.hosting.get.queryKey({ namespaceId: namespace.id }),
          () => ({ ...hosting, domain: null }),
        );
        onSuccess();
      },
      onError,
    }),
  );
  return {
    enableHosting: () => mutate({ namespaceId: namespace.id }),
    isPending,
  };
}

/** Saves the hosting configuration (admins); the hosting query refetches. */
export function useUpdateHosting({
  onSuccess,
  onError,
}: Callbacks<RouterOutputs["hosting"]["update"]>) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const queryKey = trpc.hosting.get.queryKey({ namespaceId: namespace.id });
  const { mutateAsync, isPending } = useMutation(
    trpc.hosting.update.mutationOptions({
      onSuccess: (result) => {
        onSuccess(result);
        queryClient.setQueryData(queryKey, (old) => ({
          ...(old ?? {}),
          ...result,
          domain: old?.domain || null,
        }));
        void queryClient.invalidateQueries({ queryKey });
      },
      onError,
    }),
  );
  return {
    updateHosting: (input: UpdateHostingInput) =>
      mutateAsync({ ...input, namespaceId: namespace.id }),
    isPending,
  };
}

/** The custom domain's status with Vercel, checked every 20 seconds. */
export function useDomainStatus() {
  const trpc = useTRPC();
  const namespace = useNamespace();
  const { data, isFetching, refetch } = useQuery(
    trpc.domain.checkStatus.queryOptions(
      { namespaceId: namespace.id },
      {
        refetchInterval: 20000,
      },
    ),
  );

  return {
    status: data?.status,
    domainJson: data?.response.domainJson,
    configJson: data?.response.configJson,
    loading: isFetching,
    refetch,
  };
}

/** Sets the hosting's custom domain (admins). */
export function useAddDomain({
  onSuccess,
  onError,
}: Callbacks<{ slug: string }>) {
  const trpc = useTRPC();
  const namespace = useNamespace();
  const { mutate, isPending } = useMutation(
    trpc.domain.add.mutationOptions({ onSuccess, onError }),
  );
  return {
    addDomain: (domain: string) =>
      mutate({ domain, namespaceId: namespace.id }),
    isPending,
  };
}

/** Removes the hosting's custom domain (admins); the hosting query refetches. */
export function useRemoveDomain({ onSuccess }: Pick<Callbacks, "onSuccess">) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { mutate, isPending } = useMutation(
    trpc.domain.remove.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries(
          trpc.hosting.get.queryOptions({ namespaceId: namespace.id }),
        );
        onSuccess();
      },
    }),
  );
  return {
    removeDomain: () => mutate({ namespaceId: namespace.id }),
    isPending,
  };
}
