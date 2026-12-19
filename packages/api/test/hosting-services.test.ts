/**
 * The host services the proxy calls in process (L3-01): F1 resolveHosting
 * (runtime cache), F2 canAccessHosting, F3 getDefaultOrganizationSlug. The
 * database is a fake; the runtime cache is the shared @vercel/functions fake.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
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

const CACHED = { ttl: 3600, tags: ["hosting:hosting_1"] };

type Db = Record<string, Record<string, ReturnType<typeof vi.fn>>>;

const load = (region: Region, db: Db) =>
  importForRegion(region, async () => {
    vercelFunctionsFake.reset();
    vi.doMock("@vercel/functions", vercelFunctionsMock);
    vi.doMock("@agentset/db/client", () => ({ db }));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    return {
      ...(await import("../src/hosting/resolve")),
      ...(await import("../src/hosting/access")),
      ...(await import("../src/hosting/default-org")),
    };
  });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.doUnmock("@vercel/functions");
  vi.doUnmock("@agentset/db/client");
});

const hostingDb = (row: object | null) => ({
  hosting: { findFirst: vi.fn(() => Promise.resolve(row)) },
});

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
      expect([...vercelFunctionsFake.cache.keys()]).toEqual([
        "domain:docs.example.com",
      ]);
    },
  );

  it("caches the hosting with its access lists on us", async () => {
    const db = hostingDb(FULL_HOSTING);
    const { resolveHosting } = await load("us", db);

    expect(
      await resolveHosting({ mode: "domain", value: "docs.example.com" }),
    ).toEqual(FULL_HOSTING);
    expect(vercelFunctionsFake.cache.get("domain:docs.example.com")).toEqual({
      value: FULL_HOSTING,
      tags: CACHED.tags,
    });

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

    expect(vercelFunctionsFake.cache.get("slug:docs")).toEqual({
      value: ROUTING_FIELDS,
      tags: CACHED.tags,
    });
    expect(await resolveHosting({ mode: "slug", value: "docs" })).toEqual(
      ROUTING_FIELDS,
    );
    expect(db.hosting.findFirst).toHaveBeenCalledTimes(1);
  });

  it("looks up again on us when the cached entry lacks the access lists", async () => {
    const db = hostingDb(FULL_HOSTING);
    const { resolveHosting } = await load("us", db);
    vercelFunctionsFake.cache.set("slug:docs", {
      value: ROUTING_FIELDS,
      tags: CACHED.tags,
    });

    expect(await resolveHosting({ mode: "slug", value: "docs" })).toEqual(
      FULL_HOSTING,
    );
    expect(db.hosting.findFirst).toHaveBeenCalledTimes(1);
    expect(vercelFunctionsFake.cache.get("slug:docs")?.value).toEqual(
      FULL_HOSTING,
    );
  });

  it("stores in the background with waitUntil", async () => {
    const { resolveHosting } = await load("us", hostingDb(FULL_HOSTING));
    const waitUntil = vi.fn();

    await resolveHosting({ mode: "slug", value: "docs" }, { waitUntil });

    expect(waitUntil).toHaveBeenCalledTimes(1);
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
      expect(vercelFunctionsFake.cache.size).toBe(0);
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
      expect(vercelFunctionsFake.cache.size).toBe(0);
    },
  );

  it("serves a hosting without a slug, uncached", async () => {
    const row = { ...FULL_HOSTING, slug: null };
    const { resolveHosting } = await load("us", hostingDb(row));

    expect(
      await resolveHosting({ mode: "domain", value: "docs.example.com" }),
    ).toEqual(row);
    expect(vercelFunctionsFake.cache.size).toBe(0);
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
      expect(vercelFunctionsFake.cache.size).toBe(0);
    },
  );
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
