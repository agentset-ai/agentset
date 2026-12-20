"use client";

import type { RouterOutputs } from "@/trpc/react";
import type { z } from "zod/v4";
import { useTRPC } from "@/trpc/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { createWebhookSchema, WebhookTrigger } from "@agentset/webhooks";

type Outputs = RouterOutputs["webhook"];

/** A webhook as the list shows it: never the signing secret. */
export type WebhookListItem = Outputs["list"][number];

/** One webhook with its delivery state; the secret for admins only. */
export type WebhookDetails = Outputs["get"];

/** A logged delivery attempt (Tinybird; none where logs are off). */
export type WebhookEvent = Outputs["getEvents"][number];

/** The webhook form's fields (create, or a partial update). */
export type WebhookInput = z.input<typeof createWebhookSchema>;

interface Callbacks<T = unknown> {
  onSuccess: (data: T) => void;
  onError: (error: { message: string }) => void;
}

/** The organization's webhooks. */
export function useWebhooks(organizationId: string) {
  const trpc = useTRPC();
  const { data, isLoading, error } = useQuery(
    trpc.webhook.list.queryOptions(
      { organizationId },
      {
        enabled: !!organizationId,
        staleTime: 60000, // 1 minute
      },
    ),
  );
  return { webhooks: data, isLoading, error };
}

export function useWebhook(organizationId: string, webhookId: string) {
  const trpc = useTRPC();
  return useQuery(trpc.webhook.get.queryOptions({ organizationId, webhookId }));
}

export function useWebhookEvents(organizationId: string, webhookId: string) {
  const trpc = useTRPC();
  return useQuery(
    trpc.webhook.getEvents.queryOptions({ organizationId, webhookId }),
  );
}

/** The namespaces a webhook can be limited to (ACTIVE, by name). */
export function useWebhookNamespaces(organizationId: string) {
  const trpc = useTRPC();
  return useQuery(trpc.webhook.getNamespaces.queryOptions({ organizationId }));
}

const useWebhooksCache = (organizationId: string) => {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  return {
    invalidateList: () =>
      queryClient.invalidateQueries({
        queryKey: trpc.webhook.list.queryKey({ organizationId }),
      }),
    invalidateWebhook: (webhookId: string) =>
      queryClient.invalidateQueries({
        queryKey: trpc.webhook.get.queryKey({ organizationId, webhookId }),
      }),
  };
};

export function useCreateWebhook(organizationId: string, callbacks: Callbacks) {
  const trpc = useTRPC();
  const cache = useWebhooksCache(organizationId);
  const { mutate, isPending } = useMutation(
    trpc.webhook.create.mutationOptions({
      onSuccess: (webhook) => {
        void cache.invalidateList();
        callbacks.onSuccess(webhook);
      },
      onError: callbacks.onError,
    }),
  );
  return {
    createWebhook: (input: WebhookInput) =>
      mutate({ ...input, organizationId }),
    isPending,
  };
}

export function useUpdateWebhook(
  organizationId: string,
  webhookId: string,
  callbacks: Callbacks,
) {
  const trpc = useTRPC();
  const cache = useWebhooksCache(organizationId);
  const { mutate, isPending } = useMutation(
    trpc.webhook.update.mutationOptions({
      onSuccess: (webhook) => {
        void cache.invalidateList();
        void cache.invalidateWebhook(webhookId);
        callbacks.onSuccess(webhook);
      },
      onError: callbacks.onError,
    }),
  );
  return {
    updateWebhook: (input: Partial<WebhookInput>) =>
      mutate({ ...input, organizationId, webhookId }),
    isPending,
  };
}

export function useRegenerateWebhookSecret(
  organizationId: string,
  webhookId: string,
  callbacks: Callbacks,
) {
  const trpc = useTRPC();
  const cache = useWebhooksCache(organizationId);
  const { mutate, isPending } = useMutation(
    trpc.webhook.regenerateSecret.mutationOptions({
      onSuccess: (result) => {
        void cache.invalidateWebhook(webhookId);
        callbacks.onSuccess(result);
      },
      onError: callbacks.onError,
    }),
  );
  return {
    regenerateSecret: () => mutate({ organizationId, webhookId }),
    isPending,
  };
}

export function useDeleteWebhook(
  organizationId: string,
  webhookId: string,
  callbacks: Callbacks,
) {
  const trpc = useTRPC();
  const cache = useWebhooksCache(organizationId);
  const { mutate, isPending } = useMutation(
    trpc.webhook.delete.mutationOptions({
      onSuccess: (result) => {
        void cache.invalidateList();
        callbacks.onSuccess(result);
      },
      onError: callbacks.onError,
    }),
  );
  return {
    deleteWebhook: () => mutate({ organizationId, webhookId }),
    isPending,
  };
}

/** Disables an enabled webhook, enables a disabled one. */
export function useToggleWebhook(
  organizationId: string,
  webhookId: string,
  callbacks: Callbacks,
) {
  const trpc = useTRPC();
  const cache = useWebhooksCache(organizationId);
  const { mutate, isPending } = useMutation(
    trpc.webhook.toggle.mutationOptions({
      onSuccess: (result) => {
        void cache.invalidateWebhook(webhookId);
        void cache.invalidateList();
        callbacks.onSuccess(result);
      },
      onError: callbacks.onError,
    }),
  );
  return {
    toggleWebhook: () => mutate({ organizationId, webhookId }),
    isPending,
  };
}

/** Queues a sample event of `trigger` to the webhook's URL. */
export function useSendTestWebhook(
  organizationId: string,
  callbacks: Callbacks,
) {
  const trpc = useTRPC();
  const { mutate, isPending } = useMutation(
    trpc.webhook.sendTest.mutationOptions(callbacks),
  );
  return {
    sendTest: (webhookId: string, trigger: WebhookTrigger) =>
      mutate({ organizationId, webhookId, trigger }),
    isPending,
  };
}
