"use client";

import type { orpcClient } from "@/lib/orpc";
import type { InferClientOutputs } from "@orpc/client";
import type { z } from "zod/v4";
import { useNamespace } from "@/hooks/use-namespace";
import { isORPCErrorCode } from "@/lib/orpc";
import { useORPC } from "@/lib/orpc-provider";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { updateHostingSchema } from "@agentset/api-contract/schemas/hosting";

interface Callbacks<T = void> {
  onSuccess: (result: T) => void;
  onError: (error: { message: string }) => void;
}

type Outputs = InferClientOutputs<typeof orpcClient>;

/**
 * The namespace's hosting configuration (the public schema: no id, no
 * domain, RT-C14).
 */
export type HostingData = Outputs["public"]["hosting"]["get"];

type UpdateHostingInput = z.input<typeof updateHostingSchema>;

const useHostingKey = () => {
  const namespace = useNamespace();
  const orpc = useORPC();
  return orpc.public.hosting.get.queryKey({
    input: { namespaceId: namespace.id },
  });
};

/**
 * The hosting of the namespace (`useNamespace()`). Not enabled answers 404:
 * `isNotFound`, the empty state (RT-C14).
 */
export function useHosting() {
  const namespace = useNamespace();
  const orpc = useORPC();
  const { data, isLoading, error } = useQuery(
    orpc.public.hosting.get.queryOptions({
      input: { namespaceId: namespace.id },
    }),
  );
  return {
    data,
    isLoading,
    isNotFound: isORPCErrorCode(error, "not_found"),
    error,
  };
}

/** Enables hosting for the namespace (admins); the hosting query gets it. */
export function useEnableHosting({ onSuccess, onError }: Callbacks) {
  const namespace = useNamespace();
  const orpc = useORPC();
  const queryClient = useQueryClient();
  const queryKey = useHostingKey();
  const { mutate, isPending } = useMutation(
    orpc.public.hosting.enable.mutationOptions({
      onSuccess: (hosting) => {
        queryClient.setQueryData(queryKey, hosting);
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

/**
 * Saves the hosting configuration (admins); the hosting query refetches.
 * Resolves whether it saved: a refusal goes to `onError`, never rejects.
 */
export function useUpdateHosting({
  onSuccess,
  onError,
}: Callbacks<HostingData>) {
  const namespace = useNamespace();
  const orpc = useORPC();
  const queryClient = useQueryClient();
  const queryKey = useHostingKey();
  const { mutateAsync, isPending } = useMutation(
    orpc.public.hosting.update.mutationOptions({
      onSuccess: (result) => {
        onSuccess(result);
        queryClient.setQueryData(queryKey, result);
        void queryClient.invalidateQueries({ queryKey });
      },
      onError,
    }),
  );
  return {
    updateHosting: (input: UpdateHostingInput) =>
      mutateAsync({ ...input, namespaceId: namespace.id }).then(
        () => true,
        () => false,
      ),
    isPending,
  };
}

/** The hosting's custom domain, or null (I22). */
export function useHostingDomain() {
  const namespace = useNamespace();
  const orpc = useORPC();
  const { data, isLoading } = useQuery(
    orpc.internal.domains.get.queryOptions({
      input: { namespaceId: namespace.id },
    }),
  );
  return { domain: data ?? null, isLoading };
}

/** Refetches the hosting's domain (I22) after it changed. */
const useInvalidateDomain = () => {
  const namespace = useNamespace();
  const orpc = useORPC();
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: orpc.internal.domains.get.key({
        input: { namespaceId: namespace.id },
      }),
    });
};

/**
 * The custom domain's status with Vercel, checked every 20 seconds (I21;
 * verifies a pending domain on the way).
 */
export function useDomainStatus() {
  const orpc = useORPC();
  const namespace = useNamespace();
  const { data, isFetching, refetch } = useQuery(
    orpc.internal.domains.checkStatus.queryOptions({
      input: { namespaceId: namespace.id },
      refetchInterval: 20000,
    }),
  );

  return {
    status: data?.status,
    domainJson: data?.response.domainJson,
    configJson: data?.response.configJson,
    loading: isFetching,
    refetch,
  };
}

/** Sets the hosting's custom domain (admins, I20). */
export function useAddDomain({
  onSuccess,
  onError,
}: Callbacks<{ slug: string }>) {
  const orpc = useORPC();
  const namespace = useNamespace();
  const invalidateDomain = useInvalidateDomain();
  const { mutate, isPending } = useMutation(
    orpc.internal.domains.add.mutationOptions({
      onSuccess: (domain) => {
        void invalidateDomain();
        onSuccess(domain);
      },
      onError,
    }),
  );
  return {
    addDomain: (domain: string) =>
      mutate({ domain, namespaceId: namespace.id }),
    isPending,
  };
}

/** Removes the hosting's custom domain (admins, I23). */
export function useRemoveDomain({ onSuccess, onError }: Callbacks) {
  const namespace = useNamespace();
  const orpc = useORPC();
  const invalidateDomain = useInvalidateDomain();
  const { mutate, isPending } = useMutation(
    orpc.internal.domains.remove.mutationOptions({
      onSuccess: () => {
        void invalidateDomain();
        onSuccess();
      },
      onError,
    }),
  );
  return {
    removeDomain: () => mutate({ namespaceId: namespace.id }),
    isPending,
  };
}
