/**
 * Control API for tests (`/__fakes/*`) and the non-model services: Resend,
 * Trigger.dev, S3/R2, Stripe, Vercel domains API, Tinybird, PostHog.
 */
import { gunzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";

import type {
  ChatTurn,
  FakeCall,
  FakeState,
  Handler,
  PosthogCall,
  VectorRow,
} from "./state";
import { empty, send } from "./state";

const isControl = (call: FakeCall) =>
  call.url.pathname.startsWith("/__fakes/") &&
  /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(call.host);

const control: Handler = (state, call, res) => {
  const { pathname, searchParams } = call.url;
  const route = `${call.method} ${pathname.replace("/__fakes", "")}`;
  switch (route) {
    case "GET /health":
      send(res, 200, { ok: true });
      return true;
    case "GET /emails": {
      const to = searchParams.get("to")?.toLowerCase();
      send(
        res,
        200,
        state.emails.filter(
          (email) => !to || email.to.some((addr) => addr.toLowerCase() === to),
        ),
      );
      return true;
    }
    case "GET /runs": {
      const taskId = searchParams.get("taskId");
      const contains = searchParams.get("contains");
      send(
        res,
        200,
        state.runs.filter(
          (run) =>
            (!taskId || run.taskId === taskId) &&
            (!contains || JSON.stringify(run.payload).includes(contains)),
        ),
      );
      return true;
    }
    case "GET /s3": {
      const prefix = searchParams.get("prefix") ?? "";
      send(
        res,
        200,
        [...state.s3.values()]
          .filter((object) => object.key.startsWith(prefix))
          .map(({ body: _body, ...meta }) => meta),
      );
      return true;
    }
    case "POST /vectors": {
      const { namespace, rows } = call.json<{
        namespace: string;
        rows: VectorRow[];
      }>();
      const store = vectorNamespace(state, namespace);
      for (const row of rows) store.set(String(row.id), row);
      send(res, 200, { ok: true, count: store.size });
      return true;
    }
    case "GET /vectors": {
      const namespace = searchParams.get("namespace") ?? "";
      send(res, 200, [...(state.vectors.get(namespace)?.values() ?? [])]);
      return true;
    }
    case "POST /stripe/invoices": {
      const { customer, invoices } = call.json<{
        customer: string;
        invoices: Record<string, unknown>[];
      }>();
      state.invoices.set(customer, invoices);
      send(res, 200, { ok: true });
      return true;
    }
    case "POST /stripe/payment-methods": {
      const { customer, paymentMethods } = call.json<{
        customer: string;
        paymentMethods: Record<string, unknown>[];
      }>();
      state.paymentMethods.set(customer, paymentMethods);
      send(res, 200, { ok: true });
      return true;
    }
    case "POST /stripe/subscriptions": {
      const { customer, subscriptions } = call.json<{
        customer: string;
        subscriptions: Record<string, unknown>[];
      }>();
      state.subscriptions.set(customer, subscriptions);
      send(res, 200, { ok: true });
      return true;
    }
    case "GET /stripe/calls": {
      const customer = searchParams.get("customer");
      send(
        res,
        200,
        state.stripeCalls.filter(
          (entry) =>
            !customer ||
            entry.params.customer === customer ||
            entry.params.client_reference_id === customer,
        ),
      );
      return true;
    }
    case "POST /tinybird/webhook-events": {
      const { webhookId, events } = call.json<{
        webhookId: string;
        events: Record<string, unknown>[];
      }>();
      state.webhookEvents.set(webhookId, events);
      send(res, 200, { ok: true });
      return true;
    }
    case "POST /chat": {
      const { reply } = call.json<{ reply: string }>();
      state.chatReplies.push(reply);
      send(res, 200, { ok: true });
      return true;
    }
    case "POST /chat/script": {
      const { token, turns } = call.json<{
        token: string;
        turns: ChatTurn[];
      }>();
      state.chatScripts.set(token, turns);
      send(res, 200, { ok: true });
      return true;
    }
    case "GET /provider-calls": {
      const provider = searchParams.get("provider");
      send(
        res,
        200,
        state.providerCalls.filter(
          (entry) => !provider || entry.provider === provider,
        ),
      );
      return true;
    }
    case "GET /posthog":
      send(res, 200, state.posthog);
      return true;
    case "GET /unexpected":
      send(res, 200, state.unexpected);
      return true;
    default:
      send(res, 404, { error: `unknown control route ${route}` });
      return true;
  }
};

export const vectorNamespace = (state: FakeState, namespace: string) => {
  let store = state.vectors.get(namespace);
  if (!store) {
    store = new Map();
    state.vectors.set(namespace, store);
  }
  return store;
};

// ---------- Resend ----------
const resend: Handler = (state, call, res) => {
  if (call.host !== "api.resend.com") return false;
  if (call.method === "POST" && call.url.pathname === "/emails") {
    const body = call.json<{
      from: string;
      to: string | string[];
      subject: string;
      html?: string;
      text?: string;
    }>();
    const id = state.nextId("email_");
    state.emails.push({
      id,
      from: body.from,
      to: Array.isArray(body.to) ? body.to : [body.to],
      subject: body.subject,
      html: body.html ?? "",
      text: body.text ?? "",
      createdAt: new Date().toISOString(),
    });
    send(res, 200, { id });
    return true;
  }
  send(res, 200, { data: [] });
  return true;
};

// ---------- Trigger.dev ----------
const trigger: Handler = (state, call, res) => {
  if (call.host !== "api.trigger.dev") return false;
  const { pathname } = call.url;
  const single = /^\/api\/v1\/tasks\/([^/]+)\/trigger$/.exec(pathname);
  if (call.method === "POST" && single) {
    const { payload, options } = call.json<{
      payload: unknown;
      options?: Record<string, unknown>;
    }>();
    const id = state.nextId("run_e2e");
    state.runs.push({
      id,
      taskId: decodeURIComponent(single[1]!),
      payload,
      options: options ?? {},
      createdAt: new Date().toISOString(),
    });
    res.writeHead(200, {
      "content-type": "application/json",
      "x-trigger-jwt": "e2e.public.token",
    });
    res.end(JSON.stringify({ id }));
    return true;
  }
  if (call.method === "POST" && pathname === "/api/v2/tasks/batch") {
    const { items } = call.json<{
      items: {
        task: string;
        payload: unknown;
        options?: Record<string, unknown>;
      }[];
    }>();
    const runs = items.map((item) => {
      const id = state.nextId("run_e2e");
      state.runs.push({
        id,
        taskId: item.task,
        payload: item.payload,
        options: item.options ?? {},
        createdAt: new Date().toISOString(),
      });
      return { id, taskIdentifier: item.task, isCached: false };
    });
    send(res, 200, { id: state.nextId("batch_e2e"), isCached: false, runs });
    return true;
  }
  return false;
};

// ---------- S3 / R2 ----------
const S3_BASES = ["s3.e2e.invalid", "e2e.eu.r2.cloudflarestorage.com"];
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, PUT, POST, DELETE, HEAD",
  "access-control-allow-headers": "*",
  "access-control-expose-headers": "etag",
};

const xml = (res: ServerResponse, status: number, body: string) => {
  res.writeHead(status, { "content-type": "application/xml", ...CORS });
  res.end(`<?xml version="1.0" encoding="UTF-8"?>${body}`);
};

const s3: Handler = (state, call, res) => {
  const base = S3_BASES.find(
    (b) => call.host === b || call.host.endsWith(`.${b}`),
  );
  if (!base) return false;

  const segments = call.url.pathname.split("/").slice(1);
  const bucket =
    call.host === base
      ? segments.shift()
      : call.host.slice(0, -base.length - 1);
  const key = segments.map(decodeURIComponent).join("/");
  const id = `${bucket}/${key}`;
  const params = call.url.searchParams;

  if (call.method === "OPTIONS") {
    empty(res, 200, CORS);
    return true;
  }
  if (call.method === "PUT") {
    const source = call.headers["x-amz-copy-source"];
    const copied =
      typeof source === "string"
        ? state.s3.get(decodeURIComponent(source.replace(/^\//, "")))
        : undefined;
    const body = copied?.body ?? call.body;
    state.s3.set(id, {
      bucket: bucket ?? "",
      key,
      contentType: copied?.contentType ?? call.headers["content-type"],
      size: body.length,
      body,
    });
    if (copied) {
      xml(res, 200, `<CopyObjectResult><ETag>"e2e"</ETag></CopyObjectResult>`);
    } else empty(res, 200, { etag: '"e2e"', ...CORS });
    return true;
  }
  if (call.method === "POST" && params.has("delete")) {
    const keys = [...call.body.toString().matchAll(/<Key>([^<]*)<\/Key>/g)].map(
      (m) => m[1]!,
    );
    for (const k of keys) state.s3.delete(`${bucket}/${k}`);
    xml(
      res,
      200,
      `<DeleteResult>${keys.map((k) => `<Deleted><Key>${k}</Key></Deleted>`).join("")}</DeleteResult>`,
    );
    return true;
  }
  if (call.method === "GET" && !key && params.get("list-type") === "2") {
    const prefix = params.get("prefix") ?? "";
    const objects = [...state.s3.values()].filter(
      (object) => object.bucket === bucket && object.key.startsWith(prefix),
    );
    xml(
      res,
      200,
      `<ListBucketResult><Name>${bucket}</Name><Prefix>${prefix}</Prefix><KeyCount>${objects.length}</KeyCount><IsTruncated>false</IsTruncated>${objects
        .map(
          (o) =>
            `<Contents><Key>${o.key}</Key><Size>${o.size}</Size></Contents>`,
        )
        .join("")}</ListBucketResult>`,
    );
    return true;
  }
  const object = state.s3.get(id);
  if (call.method === "DELETE") {
    state.s3.delete(id);
    empty(res, 204, CORS);
    return true;
  }
  if (call.method === "GET" || call.method === "HEAD") {
    if (!object) {
      if (call.method === "HEAD") empty(res, 404, CORS);
      else xml(res, 404, `<Error><Code>NoSuchKey</Code></Error>`);
      return true;
    }
    res.writeHead(200, {
      "content-type": object.contentType ?? "application/octet-stream",
      "content-length": String(object.size),
      etag: '"e2e"',
      ...CORS,
    });
    res.end(call.method === "HEAD" ? undefined : object.body);
    return true;
  }
  return false;
};

// ---------- Stripe ----------
const stripeList = (data: unknown[], url: string) => ({
  object: "list",
  data,
  has_more: false,
  url,
});

const stripe: Handler = (state, call, res) => {
  if (call.host !== "api.stripe.com") return false;
  const { pathname, searchParams } = call.url;
  const form = new URLSearchParams(call.body.toString());
  state.stripeCalls.push({
    method: call.method,
    path: pathname,
    params: Object.fromEntries(
      call.method === "GET" ? searchParams.entries() : form.entries(),
    ),
  });
  if (call.method === "GET" && pathname === "/v1/prices") {
    const lookup =
      searchParams.get("lookup_keys[]") ??
      searchParams.get("lookup_keys[0]") ??
      "pro_monthly";
    send(
      res,
      200,
      stripeList(
        [
          {
            id: `price_e2e_${lookup}`,
            object: "price",
            lookup_key: lookup,
            unit_amount: 4900,
            currency: "usd",
          },
        ],
        pathname,
      ),
    );
    return true;
  }
  if (call.method === "GET" && pathname === "/v1/invoices") {
    const customer = searchParams.get("customer") ?? "";
    send(res, 200, stripeList(state.invoices.get(customer) ?? [], pathname));
    return true;
  }
  if (call.method === "GET" && pathname === "/v1/subscriptions") {
    const customer = searchParams.get("customer") ?? "";
    send(
      res,
      200,
      stripeList(state.subscriptions.get(customer) ?? [], pathname),
    );
    return true;
  }
  if (call.method === "GET" && pathname === "/v1/payment_methods") {
    const customer = searchParams.get("customer") ?? "";
    send(
      res,
      200,
      stripeList(state.paymentMethods.get(customer) ?? [], pathname),
    );
    return true;
  }
  if (call.method === "POST" && pathname === "/v1/checkout/sessions") {
    const id = state.nextId("cs_e2e_");
    send(res, 200, {
      id,
      object: "checkout.session",
      url: `https://checkout.stripe.e2e.invalid/${id}`,
      customer: form.get("customer"),
    });
    return true;
  }
  if (call.method === "POST" && pathname === "/v1/billing_portal/sessions") {
    send(res, 200, {
      id: state.nextId("bps_e2e_"),
      object: "billing_portal.session",
      url: "https://billing.stripe.e2e.invalid/session",
    });
    return true;
  }
  return false;
};

// ---------- Vercel domains API ----------
const vercel: Handler = (state, call, res) => {
  if (call.host !== "api.vercel.com") return false;
  const { pathname } = call.url;
  if (
    call.method === "POST" &&
    /^\/v10\/projects\/[^/]+\/domains$/.test(pathname)
  ) {
    const { name } = call.json<{ name: string }>();
    state.domains.set(name, { name, verified: true });
    send(res, 200, { name, apexName: name, verified: true, verification: [] });
    return true;
  }
  const project = /^\/v9\/projects\/[^/]+\/domains\/([^/]+)(\/verify)?$/.exec(
    pathname,
  );
  if (project) {
    const name = decodeURIComponent(project[1]!);
    if (call.method === "DELETE") {
      state.domains.delete(name);
      send(res, 200, {});
      return true;
    }
    const domain = state.domains.get(name);
    if (!domain) {
      send(res, 404, {
        error: { code: "not_found", message: "Domain not found" },
      });
      return true;
    }
    send(res, 200, { ...domain, apexName: name, verification: [] });
    return true;
  }
  if (
    call.method === "GET" &&
    /^\/v6\/domains\/[^/]+\/config$/.test(pathname)
  ) {
    send(res, 200, { misconfigured: false, configuredBy: "CNAME" });
    return true;
  }
  return false;
};

// ---------- Tinybird, PostHog ----------
const analytics: Handler = (state, call, res) => {
  if (call.host === "tinybird.e2e.invalid") {
    if (call.method === "POST") {
      send(res, 202, { successful_rows: 1, quarantined_rows: 0 });
      return true;
    }
    const webhookId = call.url.searchParams.get("webhookId");
    const data =
      call.url.pathname === "/v0/pipes/get_webhook_events.json" && webhookId
        ? (state.webhookEvents.get(webhookId) ?? [])
        : [];
    send(res, 200, { data, meta: [], rows: data.length });
    return true;
  }
  if (call.host.endsWith(".posthog.com")) {
    const { pathname } = call.url;
    if (pathname.startsWith("/static/") || pathname.endsWith(".js")) {
      res.writeHead(200, { "content-type": "application/javascript" });
      res.end("");
      return true;
    }
    if (/^\/(flags|decide|array)(\/|$)/.test(pathname)) {
      send(res, 200, POSTHOG_CONFIG);
      return true;
    }
    if (call.method === "POST") {
      state.posthog.push({
        host: call.host,
        path: pathname,
        events: posthogEvents(call),
      });
    }
    send(res, 200, { status: 1 });
    return true;
  }
  return false;
};

/** Flags and remote config: no flags, no lazily loaded extensions. */
const POSTHOG_CONFIG = {
  flags: {},
  featureFlags: {},
  featureFlagPayloads: {},
  errorsWhileComputingFlags: false,
  sessionRecording: false,
  surveys: false,
  heatmaps: false,
  autocaptureExceptions: false,
  capturePerformance: false,
  siteApps: [],
};

/** Events of a capture request: JSON, gzip or base64 (`data=`) body. */
const posthogEvents = (call: FakeCall): PosthogCall["events"] => {
  try {
    const gzip = call.body[0] === 0x1f && call.body[1] === 0x8b;
    let text = gzip
      ? gunzipSync(call.body).toString("utf8")
      : call.body.toString("utf8");
    if (text.startsWith("data=")) {
      const data = decodeURIComponent(text.slice(5).split("&")[0] ?? "");
      text = Buffer.from(data, "base64").toString("utf8");
    }
    const parsed = JSON.parse(text) as unknown;
    const items = Array.isArray(parsed)
      ? parsed
      : ((parsed as { batch?: unknown[] }).batch ?? [parsed]);
    return items.flatMap((item) => {
      const { event, properties } = (item ?? {}) as {
        event?: unknown;
        properties?: { $current_url?: unknown };
      };
      if (typeof event !== "string") return [];
      const url = properties?.$current_url;
      return [{ event, url: typeof url === "string" ? url : undefined }];
    });
  } catch {
    return [];
  }
};

export const handleService = async (
  state: FakeState,
  call: FakeCall,
  res: ServerResponse,
) => {
  if (isControl(call)) return control(state, call, res);
  for (const handler of [resend, trigger, s3, stripe, vercel, analytics]) {
    if (await handler(state, call, res)) return true;
  }
  return false;
};
