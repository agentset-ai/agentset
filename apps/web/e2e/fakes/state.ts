import type { IncomingHttpHeaders, ServerResponse } from "node:http";

export interface FakeCall {
  host: string;
  method: string;
  url: URL;
  headers: IncomingHttpHeaders;
  body: Buffer;
  json: <T = Record<string, unknown>>() => T;
}

export type Handler = (
  state: FakeState,
  call: FakeCall,
  res: ServerResponse,
) => boolean | Promise<boolean>;

export interface SentEmail {
  id: string;
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  createdAt: string;
}

export interface TriggeredRun {
  id: string;
  taskId: string;
  payload: unknown;
  options: Record<string, unknown>;
  createdAt: string;
}

export interface VectorRow {
  id: string;
  text?: string;
  vector?: number[];
  [key: string]: unknown;
}

export interface S3Object {
  bucket: string;
  key: string;
  contentType: string | undefined;
  size: number;
  body: Buffer;
}

/** A request the app made to the Stripe API (form-encoded params, flattened). */
export interface StripeCall {
  method: string;
  path: string;
  params: Record<string, string>;
}

/** A request the browser's PostHog client sent through the app's proxy. */
export interface PosthogCall {
  host: string;
  path: string;
  /** events of a capture request, with the page they were captured on */
  events: { event: string; url?: string }[];
}

export interface ProviderCall {
  provider: string;
  operation: string;
  host: string;
  path: string;
  body: unknown;
}

/**
 * One model turn of a scripted chat: a call of one of the app's tools, or a
 * text answer.
 */
export type ChatTurn =
  { tool: string; input: Record<string, unknown> } | { text: string };

export const createState = () => {
  let counter = 0;
  return {
    nextId: (prefix: string) => `${prefix}${(++counter).toString(36)}`,
    emails: [] as SentEmail[],
    runs: [] as TriggeredRun[],
    /** turbopuffer namespace / pinecone namespace → rows */
    vectors: new Map<string, Map<string, VectorRow>>(),
    s3: new Map<string, S3Object>(),
    domains: new Map<string, { name: string; verified: boolean }>(),
    /** stripe customer id → invoices */
    invoices: new Map<string, Record<string, unknown>[]>(),
    /** stripe customer id → payment methods */
    paymentMethods: new Map<string, Record<string, unknown>[]>(),
    /** stripe customer id → active subscriptions */
    subscriptions: new Map<string, Record<string, unknown>[]>(),
    stripeCalls: [] as StripeCall[],
    /** webhook id → Tinybird delivery log rows */
    webhookEvents: new Map<string, Record<string, unknown>[]>(),
    providerCalls: [] as ProviderCall[],
    posthog: [] as PosthogCall[],
    /** chat replies, consumed in order; default reply when empty */
    chatReplies: [] as string[],
    /** script token → the turns its chat requests get, in order */
    chatScripts: new Map<string, ChatTurn[]>(),
    unexpected: [] as string[],
  };
};

export type FakeState = ReturnType<typeof createState>;

export const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

export const empty = (
  res: ServerResponse,
  status: number,
  headers: Record<string, string> = {},
) => {
  res.writeHead(status, headers);
  res.end();
};

/** Deterministic unit vector for a text (same text → same vector). */
export const embed = (text: string, dimensions = 8) => {
  const vector: number[] = [];
  let seed = 0;
  for (const char of text) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
  for (let i = 0; i < dimensions; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    vector.push((seed % 1000) / 1000 - 0.5);
  }
  const norm = Math.hypot(...vector) || 1;
  return vector.map((v) => v / norm);
};
