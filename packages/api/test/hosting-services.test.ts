/**
 * The host services the proxy calls in process (L3-01): F1 resolveHosting
 * (Redis cache), expireHostingCache, F2 canAccessHosting, the hosting
 * page's fresh lookup and access check, F3 getDefaultOrganizationSlug. The database and Redis are fakes.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FakeRedis } from "@agentset/test-utils/fakes";
import {
  createFakeRedis,
  vercelFunctionsFake,
  vercelFunctionsMock,
} from "@agentset/test-utils/fakes";
import { importForRegion } from "@agentset/test-utils/region";

type Region = "us" | "eu";

const FULL_HOSTING = {
  id: "hosting_1",
  slug: "docs",
  protected: true,
  allowedEmailDomains: ["allowed.com"],
  allowedEmails: ["someone@example.com"],
  namespaceId: "ns_1",
};

const ROUTING_FIELDS = {
  id: "hosting_1",
  slug: "docs",
  protected: true,
  namespaceId: "ns_1",
};

const TAG_SET = "tag:hosting:hosting_1";
const TOMBSTONE = "agentset:cache:tombstone";

type Db = Record<string, Record<string, ReturnType<typeof vi.fn>>>;

let redis: FakeRedis;

const load = (
  region: Region,
  db: Db,
  functions: (
    importOriginal: () => Promise<Record<string, unknown>>,
  ) => object = vercelFunctionsMock,
) =>
  importForRegion(region, async () => {
    vercelFunctionsFake.reset();
    redis = createFakeRedis({ now: () => 1_000 });
    vi.doMock("@vercel/functions", functions);
    vi.doMock("../src/redis", () => ({ redis }));
    vi.doMock("@agentset/db/client", () => ({ db }));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    return {
      ...(await import("../src/hosting/resolve")),
      ...(await import("../src/hosting/cache")),
      ...(await import("../src/hosting/access")),
      ...(await import("../src/hosting/page")),
      ...(await import("../src/hosting/default-org")),
    };
  });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.doUnmock("@vercel/functions");
  vi.doUnmock("../src/redis");
  vi.doUnmock("@agentset/db/client");
});

const hostingDb = (row: object | null) => ({
  hosting: { findFirst: vi.fn(() => Promise.resolve(row)) },
});

/** Parsed cached value of a key (the fake stores Upstash's JSON). */
const cached = (key: string) => {
  const raw = redis.raw(key);
  return typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
};

describe("resolveHosting", () => {
  it.each<[Region, boolean]>([
    ["us", true],
    ["eu", false],
  ])("selects the allowed emails on %s: %s", async (region, selected) => {
    const db = hostingDb(null);
    const { resolveHosting } = await load(region, db);

    await resolveHosting({ mode: "slug", value: "docs" });

    expect(db.hosting.findFirst).toHaveBeenCalledWith({
      where: { slug: "docs" },
      select: {
        id: true,
        slug: true,
        protected: true,
        allowedEmailDomains: selected,
        allowedEmails: selected,
        namespaceId: true,
      },
    });
  });

  it.each(["us", "eu"] as const)(
    "looks a custom domain up by its normalized host on %s",
    async (region) => {
      const db = hostingDb(FULL_HOSTING);
      const { resolveHosting } = await load(region, db);

      await resolveHosting({ mode: "domain", value: "WWW.Docs.Example.com" });

      expect(db.hosting.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { domain: { slug: "docs.example.com" } },
        }),
      );
      expect(redis.keys().sort()).toEqual([
        "hosting:domain:docs.example.com",
        TAG_SET,
      ]);
    },
  );

  it("caches the hosting with its access lists on us", async () => {
    const db = hostingDb(FULL_HOSTING);
    const { resolveHosting } = await load("us", db);

    expect(
      await resolveHosting({ mode: "domain", value: "docs.example.com" }),
    ).toEqual(FULL_HOSTING);
    expect(cached("hosting:domain:docs.example.com")).toEqual(FULL_HOSTING);
    expect(redis.ttl("hosting:domain:docs.example.com")).toBe(3600);
    expect(redis.raw(TAG_SET)).toEqual(["hosting:domain:docs.example.com"]);

    // served from the cache after
    expect(
      await resolveHosting({ mode: "domain", value: "docs.example.com" }),
    ).toEqual(FULL_HOSTING);
    expect(db.hosting.findFirst).toHaveBeenCalledTimes(1);
  });

  it("caches routing fields only on eu", async () => {
    // even if the lookup returned the allowed emails, they aren't cached
    const db = hostingDb(FULL_HOSTING);
    const { resolveHosting } = await load("eu", db);

    await resolveHosting({ mode: "slug", value: "docs" });

    expect(cached("hosting:slug:docs")).toEqual(ROUTING_FIELDS);
    expect(redis.raw(TAG_SET)).toEqual(["hosting:slug:docs"]);
    expect(await resolveHosting({ mode: "slug", value: "docs" })).toEqual(
      ROUTING_FIELDS,
    );
    expect(db.hosting.findFirst).toHaveBeenCalledTimes(1);
  });

  it("looks up again on us when the cached entry lacks the access lists", async () => {
    const db = hostingDb(FULL_HOSTING);
    const { resolveHosting } = await load("us", db);
    await redis
      .pipeline()
      .set("hosting:slug:docs", ROUTING_FIELDS, { ex: 60 })
      .exec();

    expect(await resolveHosting({ mode: "slug", value: "docs" })).toEqual(
      FULL_HOSTING,
    );
    expect(db.hosting.findFirst).toHaveBeenCalledTimes(1);
    // another shape is a miss that isn't stored over (it expires on its TTL)
    expect(cached("hosting:slug:docs")).toEqual(ROUTING_FIELDS);
  });

  it("caches only the routing fields it selects", async () => {
    const { resolveHosting } = await load(
      "us",
      hostingDb({ ...FULL_HOSTING, systemPrompt: "internal" }),
    );

    expect(await resolveHosting({ mode: "slug", value: "docs" })).toEqual(
      FULL_HOSTING,
    );
    expect(cached("hosting:slug:docs")).toEqual(FULL_HOSTING);
  });

  it("loads again while a tombstone holds the key, without storing", async () => {
    const db = hostingDb(FULL_HOSTING);
    const { resolveHosting } = await load("us", db);
    await redis
      .pipeline()
      .set("hosting:slug:docs", TOMBSTONE, { ex: 10 })
      .exec();

    expect(await resolveHosting({ mode: "slug", value: "docs" })).toEqual(
      FULL_HOSTING,
    );
    expect(await resolveHosting({ mode: "slug", value: "docs" })).toEqual(
      FULL_HOSTING,
    );
    expect(db.hosting.findFirst).toHaveBeenCalledTimes(2);
    expect(redis.raw("hosting:slug:docs")).toBe(TOMBSTONE);
  });

  it("falls back to the database when Redis fails", async () => {
    const db = hostingDb(FULL_HOSTING);
    const { resolveHosting } = await load("us", db);
    redis.failWith(new Error("redis down"));

    expect(await resolveHosting({ mode: "slug", value: "docs" })).toEqual(
      FULL_HOSTING,
    );
    expect(db.hosting.findFirst).toHaveBeenCalledTimes(1);
  });

  it.each(["us", "eu"] as const)(
    "doesn't cache an unknown hosting on %s",
    async (region) => {
      const db = hostingDb(null);
      const { resolveHosting } = await load(region, db);

      expect(
        await resolveHosting({ mode: "domain", value: "unknown.example.com" }),
      ).toBeNull();
      expect(
        await resolveHosting({ mode: "domain", value: "unknown.example.com" }),
      ).toBeNull();
      expect(db.hosting.findFirst).toHaveBeenCalledTimes(2);
      expect(redis.keys()).toEqual([]);
    },
  );

  it.each<["domain" | "slug", string]>([
    ["domain", ""],
    ["domain", " "],
    ["slug", ""],
  ])(
    "matches no hosting for an empty %s (%j) without a lookup",
    async (mode, value) => {
      const db = hostingDb(FULL_HOSTING);
      const { resolveHosting } = await load("us", db);

      expect(await resolveHosting({ mode, value })).toBeNull();
      expect(db.hosting.findFirst).not.toHaveBeenCalled();
      expect(redis.keys()).toEqual([]);
    },
  );

  it("serves and caches a hosting without a slug", async () => {
    const row = { ...FULL_HOSTING, slug: null };
    const { resolveHosting } = await load("us", hostingDb(row));

    expect(
      await resolveHosting({ mode: "domain", value: "docs.example.com" }),
    ).toEqual(row);
    expect(cached("hosting:domain:docs.example.com")).toEqual(row);
  });

  it.each(["us", "eu"] as const)(
    "routes a failed lookup like an unknown hosting on %s",
    async (region) => {
      const db = {
        hosting: {
          findFirst: vi.fn(() => Promise.reject(new Error("db down"))),
        },
      };
      const { resolveHosting } = await load(region, db);

      expect(await resolveHosting({ mode: "slug", value: "docs" })).toBeNull();
      expect(redis.keys()).toEqual([]);
    },
  );
});

describe("expireHostingCache", () => {
  it("tombstones every cached route of the hosting and the routes given", async () => {
    const { resolveHosting, expireHostingCache } = await load(
      "us",
      hostingDb(FULL_HOSTING),
    );
    await resolveHosting({ mode: "slug", value: "docs" });
    await resolveHosting({ mode: "domain", value: "docs.example.com" });

    await expireHostingCache("hosting_1", {
      slugs: ["old-docs", null],
      domains: ["WWW.Old.Example.com", undefined],
    });

    for (const key of [
      "hosting:slug:docs",
      "hosting:domain:docs.example.com",
      "hosting:slug:old-docs",
      "hosting:domain:old.example.com",
    ]) {
      expect(redis.raw(key), key).toBe(TOMBSTONE);
      expect(redis.ttl(key), key).toBe(10);
    }
    expect(redis.raw(TAG_SET)).toBeNull();
  });

  it("doesn't let a read that raced the change store its copy", async () => {
    const db = hostingDb(FULL_HOSTING);
    const { resolveHosting, expireHostingCache } = await load("us", db);
    db.hosting.findFirst.mockImplementationOnce(async () => {
      // the hosting changes after this request read it
      await expireHostingCache("hosting_1", { slugs: ["docs"] });
      return FULL_HOSTING;
    });

    await resolveHosting({ mode: "slug", value: "docs" });

    expect(redis.raw("hosting:slug:docs")).toBe(TOMBSTONE);
  });

  it("expires the runtime cache tag older deployments read", async () => {
    const { expireHostingCache } = await load("us", hostingDb(null));

    await expireHostingCache("hosting_1");

    expect(vercelFunctionsFake.expiredTags).toEqual(["hosting:hosting_1"]);
  });

  it("resolves when Redis and the runtime cache fail", async () => {
    const { expireHostingCache } = await load("us", hostingDb(null), () => ({
      getCache: () => ({
        expireTag: () => Promise.reject(new Error("cache down")),
      }),
    }));
    redis.failWith(new Error("redis down"));

    await expect(expireHostingCache("hosting_1")).resolves.toBeUndefined();
  });
});

const accessDb = ({
  member = false,
  email = "user@other.com",
  hosting = FULL_HOSTING,
}: {
  member?: boolean;
  email?: string;
  hosting?: object | null;
} = {}) => ({
  hosting: { findUnique: vi.fn(() => Promise.resolve(hosting)) },
  user: { findUnique: vi.fn(() => Promise.resolve({ email })) },
  member: {
    findFirst: vi.fn(() => Promise.resolve(member ? { id: "member_1" } : null)),
  },
});

const MEMBER_QUERY = {
  where: {
    userId: "user_1",
    organization: { namespaces: { some: { id: "ns_1" } } },
  },
  select: { id: true },
};

describe("canAccessHosting on us", () => {
  it.each<[string, string, boolean, boolean]>([
    ["an allowed email", "someone@example.com", false, true],
    ["an allowed email domain", "user@allowed.com", false, true],
    ["a member", "user@other.com", true, true],
    ["anyone else", "user@other.com", false, false],
  ])("answers for %s", async (_label, email, member, expected) => {
    const db = accessDb({ member });
    const { canAccessHosting } = await load("us", db);

    expect(await canAccessHosting(FULL_HOSTING, { id: "user_1", email })).toBe(
      expected,
    );
    // the cached access lists and the session's email are used
    expect(db.hosting.findUnique).not.toHaveBeenCalled();
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it("checks membership only when the email isn't allowed", async () => {
    const db = accessDb({ member: true });
    const { canAccessHosting } = await load("us", db);

    await canAccessHosting(FULL_HOSTING, {
      id: "user_1",
      email: "someone@example.com",
    });
    expect(db.member.findFirst).not.toHaveBeenCalled();

    await canAccessHosting(FULL_HOSTING, {
      id: "user_1",
      email: "user@other.com",
    });
    expect(db.member.findFirst).toHaveBeenCalledWith(MEMBER_QUERY);
  });

  it("denies access when the check fails", async () => {
    const db = accessDb();
    db.member.findFirst.mockImplementation(() =>
      Promise.reject(new Error("db down")),
    );
    const { canAccessHosting } = await load("us", db);

    expect(
      await canAccessHosting(FULL_HOSTING, {
        id: "user_1",
        email: "user@other.com",
      }),
    ).toBe(false);
  });
});

describe("canAccessHosting on eu", () => {
  it.each<[string, { email?: string; member?: boolean }, boolean]>([
    ["an allowed email", { email: "someone@example.com" }, true],
    ["an allowed email domain", { email: "user@allowed.com" }, true],
    ["an organization member", { member: true }, true],
    ["anyone else", {}, false],
  ])(
    "reads the access lists from the database for %s",
    async (_label, options, expected) => {
      const db = accessDb(options);
      const { canAccessHosting } = await load("eu", db);

      // the session's email isn't used: the user's email is read again
      expect(
        await canAccessHosting(ROUTING_FIELDS, {
          id: "user_1",
          email: "session@example.com",
        }),
      ).toBe(expected);
      expect(db.hosting.findUnique).toHaveBeenCalledWith({
        where: { id: "hosting_1" },
        select: {
          allowedEmailDomains: true,
          allowedEmails: true,
          namespaceId: true,
        },
      });
      expect(db.user.findUnique).toHaveBeenCalledWith({
        where: { id: "user_1" },
        select: { email: true },
      });
    },
  );

  it("ignores access lists on the hosting it is given", async () => {
    // the database says the user's email isn't allowed
    const db = accessDb({ hosting: { ...FULL_HOSTING, allowedEmails: [] } });
    const { canAccessHosting } = await load("eu", db);

    expect(
      await canAccessHosting(FULL_HOSTING, {
        id: "user_1",
        email: "someone@example.com",
      }),
    ).toBe(false);
    expect(db.hosting.findUnique).toHaveBeenCalledTimes(1);
  });

  it("denies access to unknown hostings", async () => {
    const db = accessDb({ hosting: null, member: true });
    const { canAccessHosting } = await load("eu", db);

    expect(
      await canAccessHosting(ROUTING_FIELDS, {
        id: "user_1",
        email: "someone@example.com",
      }),
    ).toBe(false);
    expect(db.member.findFirst).not.toHaveBeenCalled();
  });

  it("denies access when the check fails", async () => {
    const db = accessDb();
    db.user.findUnique.mockImplementation(() =>
      Promise.reject(new Error("db down")),
    );
    const { canAccessHosting } = await load("eu", db);

    expect(
      await canAccessHosting(ROUTING_FIELDS, {
        id: "user_1",
        email: "someone@example.com",
      }),
    ).toBe(false);
  });
});

describe("findHostingPage", () => {
  it.each<[string, { mode: "id" | "domain" | "slug"; value: string }, object]>([
    ["an id", { mode: "id", value: "hosting_1" }, { id: "hosting_1" }],
    [
      "a domain",
      { mode: "domain", value: " WWW.Docs.Example.com " },
      { domain: { slug: "docs.example.com" } },
    ],
    ["a slug", { mode: "slug", value: "docs" }, { slug: "docs" }],
  ])(
    "reads the hosting by %s from the database",
    async (_label, lookup, where) => {
      const db = hostingDb(FULL_HOSTING);
      const { findHostingPage } = await load("us", db);

      for (let i = 0; i < 2; i++) {
        expect(await findHostingPage(lookup)).toEqual(FULL_HOSTING);
      }
      // never cached
      expect(db.hosting.findFirst).toHaveBeenCalledTimes(2);
      expect(db.hosting.findFirst).toHaveBeenCalledWith({
        where,
        include: {
          namespace: { select: { organization: { select: { name: true } } } },
        },
      });
      expect(redis.commands).toEqual([]);
    },
  );

  it("finds nothing for an empty host or slug", async () => {
    const db = hostingDb(FULL_HOSTING);
    const { findHostingPage } = await load("us", db);

    expect(await findHostingPage({ mode: "domain", value: " " })).toBeNull();
    expect(await findHostingPage({ mode: "slug", value: "" })).toBeNull();
    expect(db.hosting.findFirst).not.toHaveBeenCalled();
  });
});

describe("getHostingPageAccess", () => {
  const user = (email: string) => () =>
    Promise.resolve({ id: "user_1", email });

  it("opens a public hosting without loading the user", async () => {
    const { getHostingPageAccess } = await load("us", accessDb());
    const loadUser = vi.fn(user("user@other.com"));

    expect(
      await getHostingPageAccess(
        { ...FULL_HOSTING, protected: false },
        loadUser,
      ),
    ).toBe("ok");
    expect(loadUser).not.toHaveBeenCalled();
  });

  it.each<
    [
      string,
      () => Promise<{ id: string; email: string } | null>,
      boolean,
      string,
    ]
  >([
    ["no user", () => Promise.resolve(null), false, "login"],
    ["an allowed email", user("someone@example.com"), false, "ok"],
    ["an allowed email domain", user("user@allowed.com"), false, "ok"],
    ["a member", user("user@other.com"), true, "ok"],
    ["anyone else", user("user@other.com"), false, "not-allowed"],
  ])(
    "answers %s on both regions from the hosting given",
    async (_label, loadUser, member, expected) => {
      for (const region of ["us", "eu"] as const) {
        const db = accessDb({ member });
        const { getHostingPageAccess } = await load(region, db);

        expect(await getHostingPageAccess(FULL_HOSTING, loadUser), region).toBe(
          expected,
        );
        expect(db.hosting.findUnique).not.toHaveBeenCalled();
      }
    },
  );

  it("denies access when the check fails", async () => {
    const db = accessDb();
    db.member.findFirst.mockImplementation(() =>
      Promise.reject(new Error("db down")),
    );
    const { getHostingPageAccess } = await load("us", db);

    expect(
      await getHostingPageAccess(FULL_HOSTING, user("user@other.com")),
    ).toBe("not-allowed");
  });
});

describe("isAllowedHostingEmail", () => {
  it.each<[string, boolean]>([
    ["someone@example.com", true],
    ["user@allowed.com", true],
    ["user@sub.allowed.com", false],
    ["other@example.com", false],
    ["no-at-sign", false],
  ])("%s is %s", async (email, expected) => {
    const { isAllowedHostingEmail } = await load("us", {});

    expect(isAllowedHostingEmail(FULL_HOSTING, email)).toBe(expected);
  });
});

describe("getDefaultOrganizationSlug", () => {
  const ORGS = [
    { id: "org_a", slug: "a", members: ["user_1"] },
    { id: "org_b", slug: "b", members: ["user_2"] },
  ];

  const loadOrgs = async (
    orgs: { id: string; slug: string; members: string[] }[],
  ) => {
    const findFirst = vi.fn(
      ({
        where,
      }: {
        where: { id?: string; members: { some: { userId: string } } };
      }) =>
        Promise.resolve(
          orgs.find(
            (org) =>
              (!where.id || org.id === where.id) &&
              org.members.includes(where.members.some.userId),
          ) ?? null,
        ),
    );
    const { getDefaultOrganizationSlug } = await load("us", {
      organization: { findFirst },
    });
    return { getDefaultOrganizationSlug, findFirst };
  };

  it("returns the active organization of a member", async () => {
    const { getDefaultOrganizationSlug } = await loadOrgs([
      ...ORGS,
      { id: "org_c", slug: "c", members: ["user_1"] },
    ]);

    expect(
      await getDefaultOrganizationSlug({
        userId: "user_1",
        activeOrganizationId: "org_c",
      }),
    ).toBe("c");
  });

  it("falls back to an organization of the user when not a member of the active one", async () => {
    const { getDefaultOrganizationSlug } = await loadOrgs(ORGS);

    expect(
      await getDefaultOrganizationSlug({
        userId: "user_1",
        activeOrganizationId: "org_b",
      }),
    ).toBe("a");
  });

  it("uses any organization of the user without an active one", async () => {
    const { getDefaultOrganizationSlug, findFirst } = await loadOrgs(ORGS);

    expect(
      await getDefaultOrganizationSlug({
        userId: "user_1",
        activeOrganizationId: null,
      }),
    ).toBe("a");
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith({
      where: { members: { some: { userId: "user_1" } } },
      select: { slug: true },
    });
  });

  it("returns null when the user has no organization", async () => {
    const { getDefaultOrganizationSlug } = await loadOrgs(ORGS);

    expect(
      await getDefaultOrganizationSlug({
        userId: "user_3",
        activeOrganizationId: "org_b",
      }),
    ).toBeNull();
  });

  it("returns null when the lookup fails", async () => {
    const { getDefaultOrganizationSlug } = await load("us", {
      organization: {
        findFirst: vi.fn(() => Promise.reject(new Error("db down"))),
      },
    });

    expect(
      await getDefaultOrganizationSlug({
        userId: "user_1",
        activeOrganizationId: null,
      }),
    ).toBeNull();
  });
});
