/**
 * The raw API routes over HTTP: better-auth (`/api/auth/*`, per-host
 * instances, host-bound sessions), the chat streams, hosting search and the
 * Stripe webhook. The RPC mount has its own file (rpc.spec.ts). Each route
 * answers every method: OPTIONS 204 + `Allow`, others 405 with no body and
 * `Allow` (M-16).
 */
import { createHmac } from "node:crypto";

import type { RawResponse } from "../support/http";
import type { Tenant } from "../support/world";
import { fakes } from "../fakes/client";
import { DEFAULT_CHAT_REPLY } from "../fakes/providers";
import { login } from "../support/auth";
import { HOSTS, port, SESSION_COOKIE } from "../support/config";
import { expect, test } from "../support/fixtures";
import { hostRequest } from "../support/http";
import { loginCode, magicLink } from "../support/mail";
import {
  createHosting,
  getPool,
  uid,
  vectorNamespaceName,
  WORLD,
} from "../support/world";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const { app, publicDomain, protectedDomain, plainDomain } = HOSTS;

/** e2e env (support/env.ts): a test secret, never a Stripe one */
const STRIPE_WEBHOOK_SECRET = "whsec_e2e_placeholder";

const allowFor = (methods: Method[]) =>
  [...methods, ...(methods.includes("GET") ? ["HEAD"] : []), "OPTIONS"]
    .sort()
    .join(", ");

const ROUTES: [string, Method[]][] = [
  ["/api/auth/get-session", ["GET", "POST"]],
  ["/api/chat", ["POST"]],
  ["/api/hosting-chat", ["POST"]],
  ["/api/hosting-search", ["POST"]],
  ["/api/stripe/webhook", ["POST"]],
];

const json = { "content-type": "application/json" };

const postJson = (host: string, path: string, body: unknown, headers = {}) =>
  hostRequest(host, path, {
    method: "POST",
    headers: { ...json, origin: originOf(host), ...headers },
    body: JSON.stringify(body),
  });

const originOf = (host: string) =>
  `${host.startsWith("localhost:") || host.includes(".localhost:") ? "http" : "https"}://${host}`;

/** `Cookie` header of the session cookie a response sets ("" if deleted). */
const sessionCookie = (res: RawResponse) => {
  const set = [res.headers["set-cookie"] ?? []]
    .flat()
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return set?.split(";")[0];
};

const getSession = (host: string, cookie?: string) =>
  hostRequest(host, "/api/auth/get-session", {
    headers: cookie ? { cookie } : {},
  });

/** Signs in with an emailed code on `host`; returns the session cookie. */
const signInWithCode = async (host: string, email: string) => {
  const sent = await postJson(
    host,
    "/api/auth/email-otp/send-verification-otp",
    {
      email,
      type: "sign-in",
    },
  );
  expect(sent.status, sent.body).toBe(200);
  const res = await postJson(host, "/api/auth/sign-in/email-otp", {
    email,
    otp: await loginCode(email),
  });
  expect(res.status, res.body).toBe(200);
  const cookie = sessionCookie(res);
  expect(cookie).toBeTruthy();
  return cookie!;
};

/**
 * A chat whose model searches once, then answers citing the chunk found:
 * the tenant's vector store holds the chunk, the fake model plays the script
 * for requests carrying the token.
 */
const scriptSearchChat = async (tenant: Tenant) => {
  const token = uid();
  const chunk = {
    id: `doc${tenant.id}#c1`,
    documentId: `doc${tenant.id}`,
    sequence_number: 0,
    filename: "handbook.pdf",
    text: `Namespaces keep each tenant's documents apart (${token}).`,
  };
  const input = { query: "namespaces", mode: "semantic", label: "Namespaces" };
  const answer = `Namespaces isolate documents <citation ids="${chunk.id}" />`;
  await fakes.seedVectors(vectorNamespaceName(tenant.namespaceId), [chunk]);
  await fakes.scriptChat(token, [{ tool: "search", input }, { text: answer }]);
  const messages = [
    {
      id: "m1",
      role: "user",
      parts: [
        { type: "text", text: `What is a namespace? [e2e-script:${token}]` },
      ],
    },
  ];
  return { token, chunk, input, answer, messages };
};

type StreamEvent = { type: string } & Record<string, unknown>;

/** The `data:` events of a UI message stream, `[DONE]` as a type. */
const streamEvents = (body: string) =>
  [...body.matchAll(/^data: (.*)$/gm)].map(([, data]): StreamEvent =>
    data === "[DONE]" ? { type: "[DONE]" } : (JSON.parse(data!) as StreamEvent),
  );

/** UI message stream (v1) of a search step and the answer, deltas collapsed. */
const SEARCH_STREAM = [
  "start",
  "start-step",
  "tool-input-start",
  "tool-input-delta",
  "tool-input-available",
  "tool-output-available",
  "finish-step",
  "start-step",
  "text-start",
  "text-delta",
  "text-end",
  "finish-step",
  "finish",
  "[DONE]",
];

const expectSearchStream = async (
  res: RawResponse,
  chat: Awaited<ReturnType<typeof scriptSearchChat>>,
) => {
  expect(res.status, res.body).toBe(200);
  expect(res.headers["content-type"]).toMatch(/^text\/event-stream/);
  expect(res.headers["x-vercel-ai-ui-message-stream"]).toBe("v1");

  const events = streamEvents(res.body);
  expect(
    events
      .map((event) => event.type)
      .filter(
        (type, i, types) => !type.endsWith("-delta") || type !== types[i - 1],
      ),
  ).toEqual(SEARCH_STREAM);
  const byType = (type: string) => events.filter((e) => e.type === type);

  // the UI gets the call and the full chunks (scores included)
  const [call] = byType("tool-input-available");
  expect(call).toMatchObject({ toolName: "search", input: chat.input });
  expect(byType("tool-input-start")[0]).toMatchObject({
    toolCallId: call!.toolCallId,
    toolName: "search",
  });
  expect(
    byType("tool-input-delta")
      .map((e) => e.inputTextDelta)
      .join(""),
  ).toBe(JSON.stringify(chat.input));
  const [result] = byType("tool-output-available");
  expect(result).toMatchObject({
    toolCallId: call!.toolCallId,
    output: [
      {
        id: chat.chunk.id,
        documentId: chat.chunk.documentId,
        filename: chat.chunk.filename,
        text: chat.chunk.text,
      },
    ],
  });
  expect(
    byType("text-delta")
      .map((e) => e.delta)
      .join(""),
  ).toBe(chat.answer);

  // the model's second step got the chunk, without the ranking scores
  const steps = (await fakes.providerCalls("azure")).filter(
    (c) =>
      c.operation === "responses" &&
      JSON.stringify(c.body).includes(chat.token),
  );
  expect(steps).toHaveLength(2);
  const { input } = steps[1]!.body as { input: Record<string, unknown>[] };
  const output = JSON.stringify(
    input.find((item) => item.type === "function_call_output")?.output,
  );
  expect(output).toContain(chat.token);
  expect(output).toContain(chat.chunk.filename);
  expect(output).not.toMatch(/score/i);
};

test.describe("raw API routes @api", () => {
  test.describe("methods", () => {
    for (const [path, methods] of ROUTES) {
      const allow = allowFor(methods);

      test(`${path}: OPTIONS 204 + Allow`, async () => {
        const res = await hostRequest(app, path, { method: "OPTIONS" });
        expect(res.status).toBe(204);
        expect(res.body).toBe("");
        expect(res.headers.allow).toBe(allow);
      });

      for (const method of (["GET", "PUT", "PATCH", "DELETE"] as const).filter(
        (m) => !methods.includes(m),
      )) {
        test(`${path}: ${method} 405`, async () => {
          const res = await hostRequest(app, path, {
            method,
            headers: { "sec-fetch-site": "same-origin" },
          });
          expect(res.status).toBe(405);
          expect(res.body).toBe("");
          expect(res.headers.allow).toBe(allow);
        });
      }
    }
  });

  test.describe("better-auth", () => {
    test("get-session without a cookie: null", async () => {
      for (const host of [app, publicDomain]) {
        const res = await getSession(host);
        expect(res.status).toBe(200);
        expect(res.body).toBe("null");
      }
    });

    test("magic link on the app host: link on that host", async () => {
      const email = `routes-${uid()}@e2e.test`;
      const res = await postJson(app, "/api/auth/sign-in/magic-link", {
        email,
        callbackURL: "/",
      });
      expect(res.status, res.body).toBe(200);
      const link = new URL(await magicLink(email));
      expect(link.origin).toBe(`http://${app}`);
      expect(link.pathname).toBe("/api/auth/magic-link/verify");
    });

    test("magic link on a custom domain: refused, no email (S-3)", async () => {
      const email = `routes-${uid()}@e2e.test`;
      const res = await postJson(
        protectedDomain,
        "/api/auth/sign-in/magic-link",
        { email, callbackURL: "/" },
      );
      expect(res.status).toBe(403);
      expect(res.json()).toMatchObject({
        message:
          "Magic link sign-in is not available on this domain. Use a login code instead.",
      });
    });

    test("an origin other than the host's is not trusted", async () => {
      const res = await postJson(
        publicDomain,
        "/api/auth/sign-in/magic-link",
        { email: `routes-${uid()}@e2e.test`, callbackURL: "/" },
        { origin: originOf(protectedDomain) },
      );
      expect(res.status).toBe(403);
    });

    test("code sign-in on a custom domain: a session for that host only", async () => {
      const email = `routes-${uid()}@allowed.e2e.test`;
      const cookie = await signInWithCode(protectedDomain, email);

      const own = await getSession(protectedDomain, cookie);
      expect(own.status).toBe(200);
      expect(own.json()).toMatchObject({
        user: { email },
        session: { host: protectedDomain },
      });

      // another hosting's domain and the app host: signed out
      for (const host of [publicDomain, app]) {
        const other = await getSession(host, cookie);
        expect(other.status, host).toBe(200);
        expect(other.body, host).toBe("null");
      }
      const rpc = await hostRequest(app, "/api/rpc/public/namespaces/list", {
        method: "POST",
        headers: {
          ...json,
          cookie,
          "sec-fetch-site": "same-origin",
          "x-organization-id": WORLD.org.id,
        },
        body: "{}",
      });
      expect(rpc.status).toBe(401);

      // X-13: a hosted visitor gets an organization with an API key, the
      // domain recorded on the user
      const { rows } = await getPool().query<{
        referrerDomain: string | null;
        keys: string;
      }>(
        `SELECT u."referrerDomain", count(k.id) AS keys FROM "user" u
         JOIN member m ON m."userId" = u.id
         LEFT JOIN "OrganizationApiKey" k ON k."organizationId" = m."organizationId"
         WHERE u.email = $1 GROUP BY u.id`,
        [email],
      );
      expect(rows).toEqual([{ referrerDomain: protectedDomain, keys: "1" }]);

      // sign-out ends the session and deletes the cookie
      const out = await postJson(
        protectedDomain,
        "/api/auth/sign-out",
        {},
        {
          cookie,
        },
      );
      expect(out.status, out.body).toBe(200);
      expect(sessionCookie(out)).toBe(`${SESSION_COOKIE}=`);
      expect((await getSession(protectedDomain, cookie)).body).toBe("null");
    });

    test("a session from before host binding: usable on custom domains", async () => {
      const { header } = await login(WORLD.alice.id);
      const res = await getSession(protectedDomain, header);
      expect(res.status).toBe(200);
      expect(res.json()).toMatchObject({ user: { email: WORLD.alice.email } });
    });
  });

  test.describe("hosting routes", () => {
    const secret = `/api/hosting-search?namespaceId=${WORLD.secret.id}`;

    test("hosting-search: protected hosting needs a session of its host", async () => {
      const anonymous = await postJson(protectedDomain, secret, { query: "x" });
      expect(anonymous.status).toBe(401);
      expect(anonymous.json()).toMatchObject({
        success: false,
        error: { code: "unauthorized" },
      });

      // a session bound to another hosting's domain
      const elsewhere = await signInWithCode(
        publicDomain,
        `routes-${uid()}@allowed.e2e.test`,
      );
      const foreign = await postJson(
        protectedDomain,
        secret,
        { query: "x" },
        { cookie: elsewhere },
      );
      expect(foreign.status).toBe(401);
    });

    test("hosting-search: missing namespace, unknown hosting", async () => {
      const missing = await postJson(plainDomain, "/api/hosting-search", {
        query: "x",
      });
      expect(missing.status).toBe(400);
      const unknown = await postJson(
        plainDomain,
        "/api/hosting-search?namespaceId=nope",
        { query: "x" },
      );
      expect(unknown.status).toBe(404);
      expect(unknown.json()).toMatchObject({
        error: { code: "not_found", message: "Hosting not found" },
      });
    });

    test("hosting-chat streams the answer as it is generated (SSE)", async () => {
      const delay = 300;
      const started = Date.now();
      const chunks: { at: number; text: string }[] = [];
      const res = await new Promise<{
        status: number;
        headers: Record<string, unknown>;
      }>((resolve, reject) => {
        void import("node:http").then(({ default: http }) => {
          const req = http.request(
            {
              host: "127.0.0.1",
              port,
              path: `/api/hosting-chat?namespaceId=${WORLD.plain.id}`,
              method: "POST",
              headers: { host: plainDomain, ...json },
            },
            (response) => {
              response.on("data", (chunk: Buffer) =>
                chunks.push({ at: Date.now(), text: chunk.toString("utf8") }),
              );
              response.on("end", () =>
                resolve({
                  status: response.statusCode ?? 0,
                  headers: response.headers,
                }),
              );
              response.on("error", reject);
            },
          );
          req.on("error", reject);
          req.end(
            JSON.stringify({
              messages: [
                {
                  id: "m1",
                  role: "user",
                  parts: [{ type: "text", text: `Hi [e2e-delay:${delay}]` }],
                },
              ],
            }),
          );
        }, reject);
      });
      const finished = Date.now();

      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toMatch(/^text\/event-stream/);
      expect(res.headers["x-vercel-ai-ui-message-stream"]).toBe("v1");
      expect(res.headers["content-length"]).toBeUndefined();

      const body = chunks.map((c) => c.text).join("");
      const deltas = [...body.matchAll(/^data: (.*)$/gm)]
        .map((m) => m[1]!)
        .filter((data) => data !== "[DONE]")
        .map((data) => JSON.parse(data) as { type: string; delta?: string })
        .filter((event) => event.type === "text-delta")
        .map((event) => event.delta)
        .join("");
      expect(deltas).toBe(DEFAULT_CHAT_REPLY);

      // the first words arrive while the model is still writing the rest
      const firstDelta = chunks.find((c) => c.text.includes('"text-delta"'));
      expect(firstDelta).toBeDefined();
      const words = DEFAULT_CHAT_REPLY.split(" ").length;
      expect(finished - firstDelta!.at).toBeGreaterThan(
        ((words - 1) * delay) / 2,
      );
      expect(firstDelta!.at - started).toBeLessThan(finished - started);
    });

    test("hosting-chat: a search step and the cited answer (UI message stream)", async ({
      tenant,
    }) => {
      const chat = await scriptSearchChat(tenant);
      await createHosting(getPool(), {
        id: `h${tenant.id}`,
        namespaceId: tenant.namespaceId,
        slug: `sse-${tenant.id}`,
      });
      const res = await postJson(
        app,
        `/api/hosting-chat?namespaceId=${tenant.namespaceId}`,
        { messages: chat.messages },
      );
      await expectSearchStream(res, chat);
      // one search query metered on the organization
      await expect
        .poll(async () => {
          const { rows } = await getPool().query<{ searchUsage: number }>(
            `select "searchUsage" from organization where id = $1`,
            [tenant.organizationId],
          );
          return rows[0]?.searchUsage;
        })
        .toBe(1);
    });

    test("chat: a member's search step and the cited answer (UI message stream)", async ({
      tenant,
    }) => {
      const chat = await scriptSearchChat(tenant);
      const { header } = await login(tenant.user.id);
      const res = await postJson(
        app,
        `/api/chat?namespaceId=ns_${tenant.namespaceId}`,
        { messages: chat.messages },
        { cookie: header },
      );
      await expectSearchStream(res, chat);
      // one playground run and one search query metered
      await expect
        .poll(async () => {
          const { rows } = await getPool().query<{
            playground: number;
            search: number;
          }>(
            `select n."totalPlaygroundUsage" as playground, o."searchUsage" as search
             from namespace n join organization o on o.id = n."organizationId"
             where n.id = $1`,
            [tenant.namespaceId],
          );
          return rows[0];
        })
        .toEqual({ playground: 1, search: 1 });
    });

    test("chat: the app session, a member's namespace", async () => {
      const path = `/api/chat?namespaceId=ns_${WORLD.docs.id}`;
      const anonymous = await postJson(app, path, {});
      expect(anonymous.status).toBe(401);
      const { header } = await login(WORLD.bob.id);
      const outsider = await postJson(app, path, {}, { cookie: header });
      expect(outsider.status).toBe(404);
    });
  });

  test.describe("Stripe webhook", () => {
    const WEBHOOK = "/api/stripe/webhook";
    // whitespace and a non-ASCII name: the signature is of the exact bytes
    const payload = `{
  "id": "evt_e2e_${uid()}", "object": "event",
  "type": "customer.created",
  "data": { "object": { "name": "Zoë" } }
}`;
    const sign = (body: string, secret = STRIPE_WEBHOOK_SECRET) => {
      const t = Math.floor(Date.now() / 1000);
      const v1 = createHmac("sha256", secret)
        .update(`${t}.${body}`, "utf8")
        .digest("hex");
      return `t=${t},v1=${v1}`;
    };
    const send = (headers: Record<string, string>, body = payload) =>
      hostRequest(app, WEBHOOK, {
        method: "POST",
        headers: { ...json, ...headers },
        body,
      });

    test("a valid signature over the raw body: accepted", async () => {
      const res = await send({ "stripe-signature": sign(payload) });
      expect(res.status, res.body).toBe(200);
      expect(res.body).toBe("Unsupported event, skipping...");
    });

    test("no signature: 400", async () => {
      const res = await send({});
      expect(res.status).toBe(400);
      expect(res.body).toBe("Webhook Error: Unable to verify the request");
    });

    test("a signature with another secret: 400", async () => {
      const res = await send({
        "stripe-signature": sign(payload, "whsec_e2e_other"),
      });
      expect(res.status).toBe(400);
      expect(res.body).toMatch(/^Webhook Error: /);
    });

    test("a re-serialized body: 400", async () => {
      const res = await send(
        { "stripe-signature": sign(payload) },
        JSON.stringify(JSON.parse(payload)),
      );
      expect(res.status).toBe(400);
    });
  });
});
