/**
 * The /api/middleware/* routes stay one release for the previous
 * deployment's proxy, which still fetches them (EU Skew Protection keeps it
 * serving up to 12 h). Same contract as before L3-01: secret header, query
 * params, JSON shapes and status codes. Delete with the routes and
 * INTERNAL_MIDDLEWARE_SECRET.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFakeRedis,
  vercelFunctionsFake,
  vercelFunctionsMock,
} from "@agentset/test-utils/fakes";

import { mockWebEnv } from "./helpers/env";

type Region = "us" | "eu";

const SECRET = "internal-middleware-secret-0123456789abcdef";
const AUTH_SECRET = "better-auth-secret-0123456789abcdefghijkl";
const HEADER = "x-agentset-middleware-secret";

const EU_HOSTNAMES = {
  NEXT_PUBLIC_APP_HOSTNAME: "eu.agentset.ai",
  NEXT_PUBLIC_API_HOSTNAME: "api.eu.agentset.ai",
};

const HOSTING = {
  id: "hosting_1",
  slug: "docs",
  protected: true,
  allowedEmailDomains: ["example.com"],
  allowedEmails: ["guest@other.com"],
  namespaceId: "ns_1",
};
const HOSTING_DOMAIN = "docs.example.com";

const USERS: Record<string, string> = {
  user_1: "user@example.com",
  user_2: "guest@other.com",
  user_3: "nobody@other.com",
};

const SESSION = {
  session: { id: "ses_1", activeOrganizationId: null },
  user: { id: "user_1", email: "user@example.com" },
};

const ORGS = [
  { id: "org_a", slug: "a", members: ["user_1"] },
  { id: "org_b", slug: "b", members: ["user_2"] },
  { id: "org_c", slug: "c", members: ["user_1"] },
];

type Select = Record<string, boolean>;
const pick = (row: Record<string, unknown>, select: Select) =>
  Object.fromEntries(Object.entries(row).filter(([key]) => select[key]));

const ROUTES = {
  session: () => import("@/app/api/(internal-api)/middleware/session/route"),
  hosting: () => import("@/app/api/(internal-api)/middleware/hosting/route"),
  "hosting/access": () =>
    import("@/app/api/(internal-api)/middleware/hosting/access/route"),
  "hosting/member": () =>
    import("@/app/api/(internal-api)/middleware/hosting/member/route"),
  "default-org": () =>
    import("@/app/api/(internal-api)/middleware/default-org/route"),
};
type Route = keyof typeof ROUTES;

const load = ({
  region = "us",
  secret = SECRET,
  session = () => Promise.resolve(SESSION),
  members = [],
}: {
  region?: Region;
  secret?: string;
  session?: () => Promise<unknown>;
  // userId:namespaceId
  members?: string[];
} = {}) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
      BETTER_AUTH_SECRET: AUTH_SECRET,
      INTERNAL_MIDDLEWARE_SECRET: secret,
      ...(region === "eu" ? EU_HOSTNAMES : {}),
    },
  }));
  vi.doMock("@vercel/functions", vercelFunctionsMock);
  vi.doMock("@agentset/api/redis", () => ({ redis: createFakeRedis() }));

  const loadSessionForHost = vi.fn((_headers: Headers, _host: string | null) =>
    session(),
  );
  vi.doMock("@/lib/auth", () => ({ loadSessionForHost }));

  const db = {
    hosting: {
      findFirst: vi.fn(
        ({
          where,
          select,
        }: {
          where: { domain?: { slug: string }; slug?: string };
          select: Select;
        }) =>
          Promise.resolve(
            (
              where.domain
                ? where.domain.slug === HOSTING_DOMAIN
                : where.slug === HOSTING.slug
            )
              ? pick(HOSTING, select)
              : null,
          ),
      ),
      findUnique: vi.fn(
        ({ where, select }: { where: { id: string }; select: Select }) =>
          Promise.resolve(
            where.id === HOSTING.id ? pick(HOSTING, select) : null,
          ),
      ),
    },
    user: {
      findUnique: vi.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(USERS[where.id] ? { email: USERS[where.id] } : null),
      ),
    },
    member: {
      findFirst: vi.fn(
        ({
          where,
        }: {
          where: {
            userId: string;
            organization: { namespaces: { some: { id: string } } };
          };
        }) =>
          Promise.resolve(
            members.includes(
              `${where.userId}:${where.organization.namespaces.some.id}`,
            )
              ? { id: "member_1" }
              : null,
          ),
      ),
    },
    organization: {
      findFirst: vi.fn(
        ({
          where,
        }: {
          where: { id?: string; members: { some: { userId: string } } };
        }) =>
          Promise.resolve(
            ORGS.find(
              (org) =>
                (!where.id || org.id === where.id) &&
                org.members.includes(where.members.some.userId),
            ) ?? null,
          ),
      ),
    },
  };
  vi.doMock("@agentset/db/client", () => ({ db }));
  vi.spyOn(console, "error").mockImplementation(() => undefined);

  const call = async (
    route: Route,
    query: string,
    headers: Record<string, string> = { [HEADER]: SECRET },
  ) => {
    const { GET } = await ROUTES[route]();
    return GET(
      new NextRequest(
        `https://app.agentset.ai/api/middleware/${route}?${query}`,
        {
          headers: { cookie: "a=b", ...headers },
        },
      ),
    );
  };

  const lookups: { mock: { calls: unknown[] } }[] = [
    loadSessionForHost,
    db.hosting.findFirst,
    db.hosting.findUnique,
    db.user.findUnique,
    db.member.findFirst,
    db.organization.findFirst,
  ];
  const servicesCalled = () =>
    lookups.reduce((calls, fn) => calls + fn.mock.calls.length, 0);

  return { call, db, loadSessionForHost, servicesCalled };
};

const json = (res: Response) => res.json() as Promise<unknown>;

beforeEach(() => {
  vercelFunctionsFake.reset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const name of [
    "@/env.client",
    "@/env.server",
    "@vercel/functions",
    "@agentset/api/redis",
    "@/lib/auth",
    "@agentset/db/client",
  ]) {
    vi.doUnmock(name);
  }
});

describe("the internal middleware secret check", () => {
  const check = async (header?: string, secret?: string) => {
    load(secret === undefined ? {} : { secret });
    const { isInternalMiddlewareRequest } = await import("@/lib/internal-api");
    return isInternalMiddlewareRequest(
      new Request("https://app.agentset.ai/api/middleware/hosting", {
        headers: header === undefined ? {} : { [HEADER]: header },
      }),
    );
  };

  it("accepts the secret", async () => {
    expect(await check(SECRET)).toBe(true);
  });

  it.each<[string, string | undefined]>([
    ["the auth secret", AUTH_SECRET],
    ["no header", undefined],
    ["a shorter value", SECRET.slice(1)],
    ["a same-length value", `${SECRET.slice(0, -1)}x`],
    // same string length, more bytes
    ["a non-ascii value", `${SECRET.slice(0, -1)}\u00e9`],
  ])("rejects %s", async (_label, header) => {
    expect(await check(header)).toBe(false);
  });

  it("rejects everything when the secret is not configured", async () => {
    for (const header of [SECRET, AUTH_SECRET, "undefined", ""]) {
      expect(await check(header, ""), header).toBe(false);
    }
  });
});

const VALID: [Route, string][] = [
  ["session", `host=${HOSTING_DOMAIN}`],
  ["hosting", `mode=domain&value=${HOSTING_DOMAIN}`],
  ["hosting/access", "hostingId=hosting_1&userId=user_1"],
  ["hosting/member", "userId=user_1&namespaceId=ns_1"],
  ["default-org", "userId=user_1"],
];

describe.each(VALID)("the %s route", (route, query) => {
  it.each<[string, Record<string, string>]>([
    ["no secret header", {}],
    ["the auth secret", { [HEADER]: AUTH_SECRET }],
    ["a wrong secret", { [HEADER]: `${SECRET.slice(0, -1)}x` }],
  ])("answers 401 to %s, without a lookup", async (_label, headers) => {
    const { call, servicesCalled } = load();

    const res = await call(route, query, headers);

    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ message: "Unauthorized" });
    expect(servicesCalled()).toBe(0);
  });

  it("answers 401 when the secret is not configured", async () => {
    const { call, servicesCalled } = load({ secret: "" });

    const res = await call(route, query);

    expect(res.status).toBe(401);
    expect(servicesCalled()).toBe(0);
  });

  it("answers 200 to the secret", async () => {
    const { call } = load();

    expect((await call(route, query)).status).toBe(200);
  });
});

describe("missing params", () => {
  it.each<[Route, string, string]>([
    ["session", "", "host is required"],
    ["session", "host=", "host is required"],
    ["hosting", "value=docs", "mode and value are required"],
    ["hosting", "mode=path&value=docs", "mode and value are required"],
    ["hosting", "mode=slug", "mode and value are required"],
    ["hosting", "mode=domain&value=", "mode and value are required"],
    ["hosting/access", "userId=user_1", "hostingId and userId are required"],
    [
      "hosting/access",
      "hostingId=hosting_1",
      "hostingId and userId are required",
    ],
    [
      "hosting/member",
      "namespaceId=ns_1",
      "userId and namespaceId are required",
    ],
    ["hosting/member", "userId=user_1", "userId and namespaceId are required"],
    ["default-org", "activeOrganizationId=org_a", "userId is required"],
  ])("%s?%s answers 400", async (route, query, message) => {
    const { call, servicesCalled } = load();

    const res = await call(route, query);

    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ message });
    expect(servicesCalled()).toBe(0);
  });
});

describe("the session route", () => {
  it("returns the session of the request host, uncached", async () => {
    const { call, loadSessionForHost } = load();

    const res = await call("session", `host=${HOSTING_DOMAIN}`);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await json(res)).toEqual({ session: SESSION });
    const [headers, host] = loadSessionForHost.mock.calls[0]!;
    expect(host).toBe(HOSTING_DOMAIN);
    // the visitor's cookies, forwarded by the previous proxy
    expect(headers.get("cookie")).toBe("a=b");
  });

  it("returns a null session when the cookie has none", async () => {
    const { call } = load({ session: () => Promise.resolve(null) });

    const res = await call("session", `host=${HOSTING_DOMAIN}`);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await json(res)).toEqual({ session: null });
  });

  it("answers 500, never a null session, when the lookup fails", async () => {
    const { call } = load({
      session: () => Promise.reject(new Error("db down")),
    });

    const res = await call("session", `host=${HOSTING_DOMAIN}`);

    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await json(res)).toEqual({ message: "Failed to load the session" });
  });
});

describe.each<[Region, Record<string, unknown>]>([
  ["us", HOSTING],
  // the previous EU proxy caches this answer, so it holds no access lists
  [
    "eu",
    {
      id: HOSTING.id,
      slug: HOSTING.slug,
      protected: HOSTING.protected,
      namespaceId: HOSTING.namespaceId,
    },
  ],
])("the hosting route on %s", (region, expected) => {
  it.each([
    ["domain", HOSTING_DOMAIN],
    ["slug", HOSTING.slug],
  ])("finds a hosting by %s", async (mode, value) => {
    const { call } = load({ region });

    const res = await call("hosting", `mode=${mode}&value=${value}`);

    expect(res.status).toBe(200);
    expect(await json(res)).toStrictEqual({ hosting: expected });
  });

  it("returns null for an unknown hosting", async () => {
    const { call } = load({ region });

    const res = await call("hosting", "mode=domain&value=unknown.example.com");

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ hosting: null });
  });

  it("looks the value up as sent, without writing the runtime cache", async () => {
    const { call, db } = load({ region });

    // the previous proxy normalized the host before sending it
    const res = await call(
      "hosting",
      `mode=domain&value=WWW.${HOSTING_DOMAIN}`,
    );

    expect(await json(res)).toEqual({ hosting: null });
    expect(db.hosting.findFirst.mock.calls[0]?.[0].where).toEqual({
      domain: { slug: `WWW.${HOSTING_DOMAIN}` },
    });

    await call("hosting", `mode=domain&value=${HOSTING_DOMAIN}`);
    await vercelFunctionsFake.drain();
    expect(vercelFunctionsFake.cache.size).toBe(0);
  });
});

describe("the hosting access route", () => {
  it.each<[string, string, string, string[], boolean]>([
    ["an allowed email domain", "hosting_1", "user_1", [], true],
    ["an allowed email", "hosting_1", "user_2", [], true],
    [
      "a member of the organization",
      "hosting_1",
      "user_3",
      ["user_3:ns_1"],
      true,
    ],
    ["anyone else", "hosting_1", "user_3", ["user_3:ns_2"], false],
    ["an unknown hosting", "hosting_9", "user_1", [], false],
    ["an unknown user", "hosting_1", "user_9", ["user_9:ns_1"], false],
  ])("for %s", async (_label, hostingId, userId, members, hasAccess) => {
    const { call } = load({ members });

    const res = await call(
      "hosting/access",
      `hostingId=${hostingId}&userId=${userId}`,
    );

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ hasAccess });
  });
});

describe("the hosting member route", () => {
  it.each<[string[], boolean]>([
    [["user_1:ns_1"], true],
    [["user_1:ns_2"], false],
  ])("with members %j", async (members, isMember) => {
    const { call } = load({ members });

    const res = await call("hosting/member", "userId=user_1&namespaceId=ns_1");

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ isMember });
  });
});

describe("the default organization route", () => {
  it.each<[string, string, string | null]>([
    [
      "the active organization of a member",
      "userId=user_1&activeOrganizationId=org_c",
      "c",
    ],
    [
      "another organization when not a member of the active one",
      "userId=user_1&activeOrganizationId=org_b",
      "a",
    ],
    ["any organization without an active one", "userId=user_2", "b"],
    [
      "null without an organization",
      "userId=user_3&activeOrganizationId=org_b",
      null,
    ],
  ])("returns %s", async (_label, query, slug) => {
    const { call } = load();

    const res = await call("default-org", query);

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ slug });
  });
});
