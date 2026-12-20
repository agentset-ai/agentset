/**
 * A hosting page in each region, with the host services in process: the
 * database is a fake that records every query, the route cache a fake Redis
 * and nothing may be fetched. Start decides from the hosting as stored now
 * (F2) in both regions: the route cache, which the Next proxy read (and EU
 * kept without access lists), is neither read nor written on the request
 * path, so a changed access list applies on the next request everywhere.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { createFakeRedis } from "@agentset/test-utils/fakes";

import { inStartRequest } from "./helpers/start-request";

type Region = "us" | "eu";

const HOST = "docs.example.com";
const KEY = `hosting:domain:${HOST}`;

const HOSTING = {
  id: "hosting_1",
  slug: "docs",
  protected: true,
  allowedEmailDomains: ["allowed.com"],
  allowedEmails: ["someone@example.com"],
  namespaceId: "ns_1",
  namespace: { organization: { name: "Acme" } },
};

const load = async ({
  region,
  lookup,
  email,
  isMember = false,
  cached,
}: {
  region: Region;
  lookup: object | null;
  email: string;
  isMember?: boolean;
  cached?: object;
}) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);

  const redis = createFakeRedis();
  if (cached) await redis.pipeline().set(KEY, cached, { ex: 3600 }).exec();
  const seeded = redis.commands.length;
  vi.doMock("@agentset/api/redis", () => ({ redis }));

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
      findUnique: vi.fn(query("hosting.findUnique", HOSTING)),
    },
    user: {
      findUnique: vi.fn(query("user.findUnique", { email })),
    },
    member: {
      findFirst: vi.fn(
        query("member.findFirst", isMember ? { id: "member_1" } : null),
      ),
    },
  };
  vi.doMock("@agentset/db/client", () => ({ drizzleDb: { query: db } }));

  const fetchMock = vi.fn(() => Promise.reject(new Error("no fetch")));
  vi.stubGlobal("fetch", fetchMock);

  const { loadHostingPage } = await import("@/lib/start/hosting.server");

  const run = async () => {
    const { result } = await inStartRequest(
      new Request(`https://${HOST}/chat`, {
        headers: {
          host: HOST,
          cookie: "__Secure-better-auth.session_token=token.signature",
        },
      }),
      () => loadHostingPage(`d.${HOST}`),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    return result.status;
  };

  /** Redis commands sent by the page (not the seeding write). */
  const redisCommands = () => redis.commands.slice(seeded);

  return { run, queries, redisCommands, db };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const path of [
    "@agentset/api/redis",
    "@/lib/auth",
    "@agentset/db/client",
  ]) {
    vi.doUnmock(path);
  }
});

describe.each<Region>(["us", "eu"])("a hosting page on %s", (region) => {
  it("reads the hosting from the database, not the route cache", async () => {
    const { run, queries, redisCommands, db } = await load({
      region,
      lookup: HOSTING,
      email: "someone@example.com",
    });

    expect(await run()).toBe("ok");
    expect(queries).toEqual(["hosting.findFirst"]);
    expect(db.hosting.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { domain: { slug: HOST } } }),
    );
    expect(redisCommands()).toEqual([]);
  });

  it("ignores a cached entry, even one granting access", async () => {
    // the cached entry still lists the user; the stored hosting no longer does
    const { run, queries, redisCommands } = await load({
      region,
      lookup: { ...HOSTING, allowedEmails: [], allowedEmailDomains: [] },
      cached: HOSTING,
      email: "someone@example.com",
    });

    expect(await run()).toBe("not-allowed");
    expect(queries).toEqual(["hosting.findFirst", "member.findFirst"]);
    expect(redisCommands()).toEqual([]);
  });

  it("finds no unknown domain, and caches nothing", async () => {
    const { run, redisCommands } = await load({
      region,
      lookup: null,
      email: "someone@example.com",
    });

    expect(await run()).toBe("not-found");
    expect(redisCommands()).toEqual([]);
  });

  it.each<[string, string, boolean, string]>([
    ["an allowed email", "someone@example.com", false, "ok"],
    ["an allowed domain", "user@allowed.com", false, "ok"],
    ["a member", "user@other.com", true, "ok"],
    ["anyone else", "user@other.com", false, "not-allowed"],
  ])(
    "decides %s from the stored hosting",
    async (_l, email, isMember, status) => {
      const { run, queries } = await load({
        region,
        lookup: HOSTING,
        email,
        isMember,
      });

      expect(await run()).toBe(status);
      // the stored access lists, then membership; never a second hosting read
      expect(queries).toEqual(
        email.endsWith("@other.com")
          ? ["hosting.findFirst", "member.findFirst"]
          : ["hosting.findFirst"],
      );
    },
  );

  it("doesn't check access for public hostings", async () => {
    const { run, queries } = await load({
      region,
      lookup: { ...HOSTING, protected: false },
      email: "user@other.com",
    });

    expect(await run()).toBe("ok");
    expect(queries).toEqual(["hosting.findFirst"]);
  });
});
