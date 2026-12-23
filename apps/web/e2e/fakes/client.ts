/** Test-side access to the fakes server state (`/__fakes/*`). */
import type {
  ChatTurn,
  PosthogCall,
  ProviderCall,
  S3Object,
  SentEmail,
  StripeCall,
  TriggeredRun,
  VectorRow,
} from "./state";
import { FAKES_URL, S3 } from "../support/config";

const call = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const res = await fetch(`${FAKES_URL}/__fakes${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  if (!res.ok)
    throw new Error(`fakes ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
};

const post = <T>(path: string, body: unknown) =>
  call<T>(path, { method: "POST", body: JSON.stringify(body) });

export const fakes = {
  emails: (to: string) =>
    call<SentEmail[]>(`/emails?to=${encodeURIComponent(to)}`),
  runs: (filter: { taskId?: string; contains?: string } = {}) =>
    call<TriggeredRun[]>(`/runs?${new URLSearchParams(filter)}`),
  s3: (prefix = "") =>
    call<Omit<S3Object, "body">[]>(`/s3?prefix=${encodeURIComponent(prefix)}`),
  seedVectors: (namespace: string, rows: VectorRow[]) =>
    post("/vectors", { namespace, rows }),
  vectors: (namespace: string) =>
    call<VectorRow[]>(`/vectors?namespace=${encodeURIComponent(namespace)}`),
  seedInvoices: (customer: string, invoices: Record<string, unknown>[]) =>
    post("/stripe/invoices", { customer, invoices }),
  seedPaymentMethods: (
    customer: string,
    paymentMethods: Record<string, unknown>[],
  ) => post("/stripe/payment-methods", { customer, paymentMethods }),
  /** The customer's active subscriptions. */
  seedSubscriptions: (
    customer: string,
    subscriptions: Record<string, unknown>[],
  ) => post("/stripe/subscriptions", { customer, subscriptions }),
  /** Stripe API calls made for a customer (or with it as client_reference_id). */
  stripeCalls: (customer: string) =>
    call<StripeCall[]>(
      `/stripe/calls?customer=${encodeURIComponent(customer)}`,
    ),
  /** Delivery log rows Tinybird returns for a webhook. */
  seedWebhookEvents: (webhookId: string, events: Record<string, unknown>[]) =>
    post("/tinybird/webhook-events", { webhookId, events }),
  queueChatReply: (reply: string) => post("/chat", { reply }),
  /**
   * The model turns of chat requests carrying `[e2e-script:<token>]`, in
   * order: tool calls the app runs, then text answers.
   */
  scriptChat: (token: string, turns: ChatTurn[]) =>
    post("/chat/script", { token, turns }),
  providerCalls: (provider?: string) =>
    call<ProviderCall[]>(
      `/provider-calls${provider ? `?provider=${provider}` : ""}`,
    ),
  /** Requests the browser's PostHog client sent through the app's proxy. */
  posthog: () => call<PosthogCall[]>("/posthog"),
  unexpected: () => call<string[]>("/unexpected"),
  /** Stores an object in the fake bucket the app reads from. */
  putObject: async (
    key: string,
    body: string,
    contentType = "application/json",
  ) => {
    const res = await fetch(`${FAKES_URL}/${S3.bucket}/${key}`, {
      method: "PUT",
      headers: { "x-e2e-host": S3.host, "content-type": contentType },
      body,
    });
    if (!res.ok) throw new Error(`fakes put ${key}: ${res.status}`);
  },
};

/** Polls until `read` returns a non-empty array (emails, runs arrive async). */
export const eventually = async <T>(
  read: () => Promise<T[]>,
  { timeout = 15_000, interval = 250 } = {},
): Promise<T[]> => {
  const deadline = Date.now() + timeout;
  for (;;) {
    const items = await read();
    if (items.length > 0 || Date.now() > deadline) return items;
    await new Promise((r) => setTimeout(r, interval));
  }
};
