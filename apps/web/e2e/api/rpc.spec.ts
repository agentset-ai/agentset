/**
 * The dashboard's RPC endpoint (`/api/rpc/*`, X-1) on the built app: app
 * hosts only (M-2), POST only, same-origin only, the app session, the
 * organization from `x-organization-id` (X-2), native Dates. Procedure
 * semantics and G-authz rows run in-process (packages/api/test/authz);
 * these rows pin the mount and its routing. Start mounts it in L3-05.
 */
import type { RawResponse } from "../support/http";
import { login } from "../support/auth";
import { HOSTS } from "../support/config";
import { target } from "../support/env";
import { expect, test } from "../support/fixtures";
import { hostRequest } from "../support/http";
import { WORLD } from "../support/world";

type Principal = "owner" | "bob" | "bad";

/** RPC body: `{ json, meta }`, meta listing the non-JSON values by path. */
type RpcBody<T> = { json: T; meta?: [number, ...(string | number)[]][] };
type RpcError = { code: string; status: number; message: string };

/** oRPC's meta type of a Date */
const DATE = 1;

const LIST = "/api/rpc/public/namespaces/list";
const GET = "/api/rpc/public/namespaces/get";
const SAME_ORIGIN = { "sec-fetch-site": "same-origin" };
const ORG = { "x-organization-id": WORLD.org.id };

const rpcError = (res: RawResponse) => res.json<RpcBody<RpcError>>().json;

test.describe("dashboard RPC @api", () => {
  test.skip(target === "start", "Start mounts /api/rpc in L3-05");

  const cookies = {} as Record<Principal, string>;

  test.beforeAll(async () => {
    cookies.owner = (
      await login(WORLD.owner.id, { activeOrganizationId: WORLD.org.id })
    ).header;
    cookies.bob = (await login(WORLD.bob.id)).header;
    cookies.bad = "__Secure-better-auth.session_token=not-a-session.invalid";
  });

  const rpc = (
    path: string,
    {
      host = HOSTS.app,
      as,
      method = "POST",
      headers = { ...SAME_ORIGIN, ...ORG },
      input,
    }: {
      host?: string;
      as?: Principal;
      method?: string;
      headers?: Record<string, string>;
      input?: unknown;
    } = {},
  ) =>
    hostRequest(host, path, {
      method,
      headers: {
        "content-type": "application/json",
        ...headers,
        ...(as && { cookie: cookies[as] }),
      },
      body:
        method === "POST"
          ? JSON.stringify(input === undefined ? {} : { json: input })
          : undefined,
    });

  test("lists the organization's namespaces, Dates revived", async () => {
    const res = await rpc(LIST, { as: "owner" });

    expect(res.status, res.body).toBe(200);
    const { json, meta } =
      res.json<RpcBody<{ id: string; createdAt: string }[]>>();
    const ids = json.map((n) => n.id);
    for (const ns of [WORLD.docs, WORLD.secret, WORLD.plain]) {
      expect(ids).toContain(`ns_${ns.id}`);
    }
    // every createdAt travels as a Date
    expect(meta).toEqual(
      expect.arrayContaining(json.map((_, i) => [DATE, i, "createdAt"])),
    );
  });

  test("accepts the prefixed organization id", async () => {
    const res = await rpc(LIST, {
      as: "owner",
      headers: { ...SAME_ORIGIN, "x-organization-id": `org_${WORLD.org.id}` },
    });
    expect(res.status, res.body).toBe(200);
  });

  test("accepts a same-origin Origin without Sec-Fetch-Site", async () => {
    const res = await rpc(LIST, {
      as: "owner",
      headers: { ...ORG, origin: `http://${HOSTS.app}` },
    });
    expect(res.status, res.body).toBe(200);
  });

  test("serves a preview deployment host (F-3)", async () => {
    const res = await rpc(LIST, { host: HOSTS.preview, as: "owner" });
    expect(res.status, res.body).toBe(200);
  });

  test("resolves a namespace by prefixed or raw id", async () => {
    for (const namespaceId of [`ns_${WORLD.docs.id}`, WORLD.docs.id]) {
      const res = await rpc(GET, { as: "owner", input: { namespaceId } });
      expect(res.status, res.body).toBe(200);
      expect(res.json<RpcBody<{ id: string }>>().json.id).toBe(
        `ns_${WORLD.docs.id}`,
      );
    }
  });

  test("answers 400 without x-organization-id", async () => {
    const res = await rpc(LIST, { as: "owner", headers: SAME_ORIGIN });
    expect(res.status).toBe(400);
    expect(rpcError(res)).toMatchObject({
      code: "bad_request",
      message: "Missing organization",
    });
  });

  test("answers 404 to a non-member of the organization", async () => {
    const res = await rpc(LIST, { as: "bob" });
    expect(res.status).toBe(404);
    expect(rpcError(res)).toMatchObject({
      code: "not_found",
      message: "Organization not found",
    });
  });

  test("answers 404 to a non-member of the namespace", async () => {
    const res = await rpc(GET, {
      as: "bob",
      input: { namespaceId: `ns_${WORLD.docs.id}` },
    });
    expect(res.status).toBe(404);
    expect(rpcError(res)).toMatchObject({
      code: "not_found",
      message: "Namespace not found",
    });
  });

  for (const as of [undefined, "bad"] as const) {
    test(`answers 401 with ${as ? "an invalid session cookie" : "no session"}`, async () => {
      const res = await rpc(LIST, { as });
      expect(res.status).toBe(401);
      expect(rpcError(res)).toMatchObject({ code: "unauthorized" });
    });
  }

  for (const [name, headers] of [
    ["no Origin, Referer or Sec-Fetch-Site", ORG],
    ["a cross-site fetch", { ...ORG, "sec-fetch-site": "cross-site" }],
    ["another Origin", { ...ORG, origin: "https://evil.e2e.test" }],
  ] as const) {
    test(`answers 403 to ${name}`, async () => {
      const res = await rpc(LIST, { as: "owner", headers });
      expect(res.status).toBe(403);
      expect(res.body).toBe("Forbidden");
    });
  }

  test("answers 405 + Allow: POST to GET", async () => {
    const res = await rpc(LIST, { as: "owner", method: "GET" });
    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe("POST");
  });

  for (const [name, host, path] of [
    ["the API host, /rpc", HOSTS.api, "/rpc/public/namespaces/list"],
    ["the API host, /api/rpc", HOSTS.api, LIST],
    ["a hosting custom domain", HOSTS.publicDomain, LIST],
    ["an unknown domain", HOSTS.unknownDomain, LIST],
  ] as const) {
    test(`answers a JSON 404 on ${name}`, async () => {
      const res = await rpc(path, { host, as: "owner" });
      expect(res.status, res.body).toBe(404);
      expect(res.headers["content-type"]).toContain("application/json");
    });
  }

  test("answers a JSON 404 for an unknown procedure", async () => {
    const res = await rpc("/api/rpc/public/nope", { as: "owner" });
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toContain("application/json");
  });
});
