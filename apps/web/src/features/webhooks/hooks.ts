"use client";

import type { orpcClient, ORPCUtils } from "@/lib/orpc";
import type { InferClientOutputs } from "@orpc/client";
import type { QueryClient } from "@tanstack/react-query";
import type { z } from "zod/v4";
// route loaders run outside React, without useORPC()
import { orpc as loaderOrpc } from "@/lib/orpc";
import { useORPC } from "@/lib/orpc-provider";
import { organizationInputQuery, organizationQuery } from "@/lib/orpc-query";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { createWebhookSchema, WebhookTrigger } from "@agentset/webhooks";

type Outputs = InferClientOutputs<typeof orpcClient>["internal"]["webhooks"];

/** A webhook as the list shows it: never the signing secret. */
export type WebhookListItem = Outputs["list"][number];

/** One webhook with its delivery state; the secret for admins only. */
export type WebhookDetails = Outputs["get"];

/** A logged delivery attempt (Tinybird; none where logs are off). */
export type WebhookEvent = Outputs["events"][number];

/** The webhook form's fields (create, or a partial update). */
export type WebhookInput = z.input<typeof createWebhookSchema>;

interface Callbacks<T = unknown> {
  onSuccess: (data: T) => void;
  onError: (error: { message: string }) => void;
}

const webhooksOptions = (orpc: ORPCUtils, organizationId: string) => {
  const list = orpc.internal.webhooks.list;
  return list.queryOptions({
    ...organizationQuery(list, organizationId),
    enabled: !!organizationId,
    staleTime: 60000, // 1 minute
  });
};

/** The organization's webhooks, newest first. */
export function useWebhooks(organizationId: string) {
  const orpc = useORPC();
  const { data, isLoading, error } = useQuery(
    webhooksOptions(orpc, organizationId),
  );
  return { webhooks: data, isLoading, error };
}

/** Route loaders: starts `useWebhooks()`'s query. */
export const prefetchWebhooks = (
  queryClient: QueryClient,
  organizationId: string,
) => queryClient.prefetchQuery(webhooksOptions(loaderOrpc, organizationId));

const webhookOptions = (
  orpc: ORPCUtils,
  organizationId: string,
  webhookId: string,
) => {
  const get = orpc.internal.webhooks.get;
  return get.queryOptions(
    organizationInputQuery(get, organizationId, { webhookId }),
  );
};

export function useWebhook(organizationId: string, webhookId: string) {
  const orpc = useORPC();
  return useQuery(webhookOptions(orpc, organizationId, webhookId));
}

/** Route loaders: starts `useWebhook()`'s query. */
export const prefetchWebhook = (
  queryClient: QueryClient,
  organizationId: string,
  webhookId: string,
) =>
  queryClient.prefetchQuery(
    webhookOptions(loaderOrpc, organizationId, webhookId),
  );

const webhookEventsOptions = (
  orpc: ORPCUtils,
  organizationId: string,
  webhookId: string,
) => {
  const events = orpc.internal.webhooks.events;
  return events.queryOptions(
    organizationInputQuery(events, organizationId, { webhookId }),
  );
};

export function useWebhookEvents(organizationId: string, webhookId: string) {
  const orpc = useORPC();
  return useQuery(webhookEventsOptions(orpc, organizationId, webhookId));
}

/** Route loaders: starts `useWebhookEvents()`'s query. */
export const prefetchWebhookEvents = (
  queryClient: QueryClient,
  organizationId: string,
  webhookId: string,
) =>
  queryClient.prefetchQuery(
    webhookEventsOptions(loaderOrpc, organizationId, webhookId),
  );

/** The namespaces a webhook can be limited to (ACTIVE, by name). */
export function useWebhookNamespaces(organizationId: string) {
  const orpc = useORPC();
  const list = orpc.internal.namespaces.listForOrg;
  return useQuery(
    list.queryOptions({
      ...organizationQuery(list, organizationId),
      enabled: !!organizationId,
      select: (namespaces) =>
        namespaces
          .map(({ id, name, slug }) => ({ id, name, slug }))
          .sort((a, b) => a.name.localeCompare(b.name)),
    }),
  );
}

const useWebhooksCache = (organizationId: string) => {
  const orpc = useORPC();
  const queryClient = useQueryClient();
  const { webhooks } = orpc.internal;
  return {
    invalidateList: () =>
      queryClient.invalidateQueries({
        queryKey: organizationQuery(webhooks.list, organizationId).queryKey,
      }),
    invalidateWebhook: (webhookId: string) =>
      queryClient.invalidateQueries({
        queryKey: organizationInputQuery(webhooks.get, organizationId, {
          webhookId,
        }).queryKey,
      }),
  };
};

export function useCreateWebhook(organizationId: string, callbacks: Callbacks) {
  const orpc = useORPC();
  const cache = useWebhooksCache(organizationId);
  const { mutate, isPending } = useMutation(
    orpc.internal.webhooks.create.mutationOptions({
      context: { organizationId },
      onSuccess: (webhook) => {
        void cache.invalidateList();
        callbacks.onSuccess(webhook);
      },
      onError: callbacks.onError,
    }),
  );
  return {
    createWebhook: (input: WebhookInput) => mutate(input),
    isPending,
  };
}

export function useUpdateWebhook(
  organizationId: string,
  webhookId: string,
  callbacks: Callbacks,
) {
  const orpc = useORPC();
  const cache = useWebhooksCache(organizationId);
  const { mutate, isPending } = useMutation(
    orpc.internal.webhooks.update.mutationOptions({
      context: { organizationId },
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
      mutate({ ...input, webhookId }),
    isPending,
  };
}

export function useRegenerateWebhookSecret(
  organizationId: string,
  webhookId: string,
  callbacks: Callbacks,
) {
  const orpc = useORPC();
  const cache = useWebhooksCache(organizationId);
  const { mutate, isPending } = useMutation(
    orpc.internal.webhooks.regenerateSecret.mutationOptions({
      context: { organizationId },
      onSuccess: (result) => {
        void cache.invalidateWebhook(webhookId);
        callbacks.onSuccess(result);
      },
      onError: callbacks.onError,
    }),
  );
  return {
    regenerateSecret: () => mutate({ webhookId }),
    isPending,
  };
}

export function useDeleteWebhook(
  organizationId: string,
  webhookId: string,
  callbacks: Callbacks,
) {
  const orpc = useORPC();
  const cache = useWebhooksCache(organizationId);
  const { mutate, isPending } = useMutation(
    orpc.internal.webhooks.delete.mutationOptions({
      context: { organizationId },
      onSuccess: (result) => {
        void cache.invalidateList();
        callbacks.onSuccess(result);
      },
      onError: callbacks.onError,
    }),
  );
  return {
    deleteWebhook: () => mutate({ webhookId }),
    isPending,
  };
}

/** Disables an enabled webhook, enables a disabled one. */
export function useToggleWebhook(
  organizationId: string,
  webhookId: string,
  callbacks: Callbacks,
) {
  const orpc = useORPC();
  const cache = useWebhooksCache(organizationId);
  const { mutate, isPending } = useMutation(
    orpc.internal.webhooks.toggle.mutationOptions({
      context: { organizationId },
      onSuccess: (result) => {
        void cache.invalidateWebhook(webhookId);
        void cache.invalidateList();
        callbacks.onSuccess(result);
      },
      onError: callbacks.onError,
    }),
  );
  return {
    toggleWebhook: () => mutate({ webhookId }),
    isPending,
  };
}

/** Queues a sample event of `trigger` to the webhook's URL. */
export function useSendTestWebhook(
  organizationId: string,
  callbacks: Callbacks,
) {
  const orpc = useORPC();
  const { mutate, isPending } = useMutation(
    orpc.internal.webhooks.sendTest.mutationOptions({
      context: { organizationId },
      ...callbacks,
    }),
  );
  return {
    sendTest: (webhookId: string, trigger: WebhookTrigger) =>
      mutate({ webhookId, trigger }),
    isPending,
  };
}
