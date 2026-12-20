import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createFakeRedis } from "@agentset/test-utils/fakes";

import { mockWebEnv } from "./helpers/env";

type Region = "us" | "eu";

const FULL_HOSTING = {
  id: "hosting_1",
  slug: "docs",
  protected: true,
  allowedEmailDomains: ["allowed.com"],
  allowedEmails: ["someone@example.com"],
  namespaceId: "ns_1",
};

const KEY = "hosting:domain:docs.example.com";
const TAG_SET = "tag:hosting:hosting_1";

const ROUTING_FIELDS = {
  id: "hosting_1",
  slug: "docs",
  protected: true,
  namespaceId: "ns_1",
};

const mockEnv = (region: Region) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
    },
  }));
};

// the hosting middleware with the host services in process: the database is
// a fake that records every query, and the proxy may not fetch anything
const loadMiddleware = async ({
  region,
  lookup,
  email,
  isMember = false,
  hasAccess = false,
  cached,
}: {
  region: Region;
  lookup: object | null;
  email: string;
  isMember?: boolean;
  /** EU: whether the user's email (read from the database) is allowed */
  hasAccess?: boolean;
  cached?: object;
}) => {
  mockEnv(region);

  const redis = createFakeRedis();
  if (cached) {
    await redis.pipeline().set(KEY, cached, { ex: 3600 }).exec();
  }
  vi.doMock("@agentset/api/redis", () => ({ redis }));
  /** The value written to the route key, and whether it went in the tag set. */
  const stored = () => {
    const raw = redis.raw(KEY);
    return {
      value: typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw,
      tagged: (redis.raw(TAG_SET) ?? []).includes(KEY),
    };
  };
  const writes = () =>
    redis.commands.filter(([command]) => command === "set").length;
  vi.doMock("better-auth/cookies", () => ({
    getSessionCookie: () => "session-cookie",
  }));
  // the session lookup resolves the cookie to a signed-in user
  vi.doMock("@/lib/auth", () => ({
    loadSessionForHost: () =>
      Promise.resolve({ user: { id: "user_1", email }, session: {} }),
  }));

  const queries: string[] = [];
  const query =
    <T>(name: string, result: T) =>
    (..._args: unknown[]) => {
      queries.push(name);
      return Promise.resolve(result);
    };
  const db = {
    hosting: {
      findFirst: vi.fn(query("hosting.findFirst", lookup)),
      findUnique: vi.fn(query("hosting.findUnique", FULL_HOSTING)),
    },
    user: {
      findUnique: vi.fn(
        query("user.findUnique", {
          email: hasAccess ? "someone@example.com" : "user@other.com",
        }),
      ),
    },
    member: {
      findFirst: vi.fn(
        query("member.findFirst", isMember ? { id: "member_1" } : null),
      ),
    },
  };
  vi.doMock("@agentset/db/client", () => ({ db }));

  const fetchMock = vi.fn(() => Promise.reject(new Error("no fetch")));
  vi.stubGlobal("fetch", fetchMock);

  const { default: HostingMiddleware } =
    await import("@/lib/middleware/hosting");

  const run = async () => {
    const res = await HostingMiddleware(
      new NextRequest("https://docs.example.com/chat", {
        headers: { host: "docs.example.com" },
      }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    return res;
  };

  return { run, stored, writes, db, queries };
};

const rewriteOf = (res: Response) => res.headers.get("x-middleware-rewrite");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const path of [
    "@/env.client",
    "@/env.server",
    "@agentset/api/redis",
    "better-auth/cookies",
    "@/lib/auth",
    "@agentset/db/client",
  ]) {
    vi.doUnmock(path);
  }
});

describe("hosting middleware on us", () => {
  it("keeps the us lookup and access checks", async () => {
    const { run, stored, queries } = await loadMiddleware({
      region: "us",
      lookup: FULL_HOSTING,
      email: "someone@example.com",
    });

    const res = await run();

    expect(stored()).toEqual({ value: FULL_HOSTING, tagged: true });
    expect(rewriteOf(res)).toBe("https://docs.example.com/hosting_1/chat");
    expect(queries).toEqual(["hosting.findFirst"]);
  });

  it("serves a cached hosting without the lookup", async () => {
    const { run, writes, queries } = await loadMiddleware({
      region: "us",
      lookup: FULL_HOSTING,
      cached: FULL_HOSTING,
      email: "someone@example.com",
    });

    const res = await run();

    expect(rewriteOf(res)).toBe("https://docs.example.com/hosting_1/chat");
    expect(queries).toEqual([]);
    // only the seeding write
    expect(writes()).toBe(1);
  });

  it("looks up again when the cached entry lacks the access lists", async () => {
    const { run, stored, queries } = await loadMiddleware({
      region: "us",
      lookup: FULL_HOSTING,
      cached: ROUTING_FIELDS,
      email: "someone@example.com",
    });

    const res = await run();

    expect(rewriteOf(res)).toBe("https://docs.example.com/hosting_1/chat");
    expect(queries).toEqual(["hosting.findFirst"]);
    // an entry in another shape isn't stored over: it expires on its TTL
    expect(stored().value).toEqual(ROUTING_FIELDS);
  });

  it("doesn't cache an unknown domain", async () => {
    const { run, writes } = await loadMiddleware({
      region: "us",
      lookup: null,
      email: "someone@example.com",
    });

    const res = await run();

    expect(rewriteOf(res)).toBe("https://docs.example.com/hosting-not-found");
    expect(writes()).toBe(0);
  });

  it.each<[string, string, boolean, string]>([
    ["an allowed domain", "user@allowed.com", false, "/hosting_1/chat"],
    ["a member", "user@other.com", true, "/hosting_1/chat"],
    ["anyone else", "user@other.com", false, "/hosting_1/not-allowed"],
  ])("routes %s as today", async (_label, email, isMember, path) => {
    const { run, queries } = await loadMiddleware({
      region: "us",
      lookup: FULL_HOSTING,
      email,
      isMember,
    });

    const res = await run();

    expect(rewriteOf(res)).toBe(`https://docs.example.com${path}`);
    // the cached access lists, then membership; never the eu access check
    expect(queries).toEqual(
      email === "user@allowed.com"
        ? ["hosting.findFirst"]
        : ["hosting.findFirst", "member.findFirst"],
    );
  });
});

describe("hosting middleware on eu", () => {
  it("caches routing fields only", async () => {
    // even if the lookup returned the allowed emails, they aren't cached
    const { run, stored } = await loadMiddleware({
      region: "eu",
      lookup: FULL_HOSTING,
      email: "someone@example.com",
      hasAccess: true,
    });

    await run();

    expect(stored()).toEqual({ value: ROUTING_FIELDS, tagged: true });
  });

  it.each<[boolean, string]>([
    [true, "/hosting_1/chat"],
    [false, "/hosting_1/not-allowed"],
  ])(
    "checks access against the database (access: %s)",
    async (hasAccess, path) => {
      const { run, db, queries } = await loadMiddleware({
        region: "eu",
        lookup: ROUTING_FIELDS,
        email: "someone@example.com",
        hasAccess,
      });

      const res = await run();

      expect(rewriteOf(res)).toBe(`https://docs.example.com${path}`);
      expect(queries.slice(0, 3).sort()).toEqual([
        "hosting.findFirst",
        "hosting.findUnique",
        "user.findUnique",
      ]);
      expect(queries.slice(3)).toEqual(hasAccess ? [] : ["member.findFirst"]);
      expect(db.hosting.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: "hosting_1" } }),
      );
      expect(db.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: "user_1" } }),
      );
    },
  );

  it("doesn't check access for public hostings", async () => {
    const { run, queries } = await loadMiddleware({
      region: "eu",
      lookup: { ...ROUTING_FIELDS, protected: false },
      email: "someone@example.com",
    });

    const res = await run();

    expect(rewriteOf(res)).toBe("https://docs.example.com/hosting_1/chat");
    expect(queries).toEqual(["hosting.findFirst"]);
  });
});
