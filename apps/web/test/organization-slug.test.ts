import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  defaultOrganizationSlug,
  isReservedOrganizationSlug,
  isValidOrganizationSlug,
  organizationSlugError,
  organizationSlugSchema,
  RESERVED_ORGANIZATION_SLUGS,
} from "@/lib/organization-slug";
import { describe, expect, it } from "vitest";

const webRoot = fileURLToPath(new URL("../", import.meta.url));

/** First segments of the route tree's paths (src/routeTree.gen.ts, routes:check keeps it current). */
const routeSegments = () => {
  const tree = readFileSync(`${webRoot}src/routeTree.gen.ts`, "utf8");
  const byFullPath = /interface FileRoutesByFullPath \{([^}]*)\}/.exec(tree);
  expect(byFullPath).not.toBeNull();
  const paths = [...byFullPath![1]!.matchAll(/^\s*'([^']+)':/gm)].map(
    (match) => match[1]!,
  );
  expect(paths).toContain("/login");
  return new Set(paths.map((path) => path.split("/")[1]!));
};

describe("reserved organization slugs", () => {
  it("cover every top-level route but the dashboard's $slug", () => {
    const segments = [...routeSegments()].filter(
      (segment) => segment !== "" && !segment.startsWith("$"),
    );
    expect(segments.length).toBeGreaterThan(10);
    const missing = segments.filter(
      (segment) => !isReservedOrganizationSlug(segment),
    );
    expect(missing, "reserve these in src/lib/organization-slug.ts").toEqual(
      [],
    );
  });

  it("cover the public files and what never reaches the router", () => {
    for (const name of readdirSync(`${webRoot}public`)) {
      expect(isReservedOrganizationSlug(name), name).toBe(true);
    }
    for (const slug of ["a", "assets", "_serverFn", "_next", "_proxy"]) {
      expect(isReservedOrganizationSlug(slug), slug).toBe(true);
    }
  });

  it("ignore case, like route matching", () => {
    expect(isReservedOrganizationSlug("API")).toBe(true);
    expect(isReservedOrganizationSlug("Create-Organization")).toBe(true);
    expect(isReservedOrganizationSlug("_serverfn")).toBe(true);
    expect(
      [...RESERVED_ORGANIZATION_SLUGS].every(
        (slug) => slug === slug.toLowerCase(),
      ),
    ).toBe(true);
  });

  it.each(["acme", "apis", "assets-team", "my-login", "a1", "profiles"])(
    "%s is free",
    (slug) => expect(isReservedOrganizationSlug(slug)).toBe(false),
  );
});

describe("organizationSlugSchema", () => {
  const issues = (slug: string, currentSlug?: string) => {
    const result = organizationSlugSchema(currentSlug).safeParse(slug);
    return result.success ? [] : result.error.issues.map((i) => i.message);
  };

  it("accepts a free slug", () => {
    expect(issues("acme")).toEqual([]);
    expect(issues("acme-2")).toEqual([]);
  });

  it.each(["assets", "api", "login", "profile", "create-organization", "a"])(
    "refuses %s with a clear message",
    (slug) => {
      expect(issues(slug)).toEqual([
        "This slug is reserved. Choose another one.",
      ]);
    },
  );

  it("names a malformed reserved slug reserved, like the server", () => {
    for (const slug of ["Login", "_serverFn"]) {
      expect(issues(slug), slug).toEqual([
        "This slug is reserved. Choose another one.",
      ]);
    }
  });

  it("refuses an empty slug with the format message", () => {
    expect(issues("")).toEqual([
      "This slug is not valid. Use lowercase letters, numbers and single hyphens.",
    ]);
  });

  it("lets an organization keep the reserved slug it has", () => {
    expect(issues("assets", "assets")).toEqual([]);
    expect(issues("login", "assets")).toEqual([
      "This slug is reserved. Choose another one.",
    ]);
  });

  it("lets an organization keep the malformed slug it has", () => {
    expect(issues("Jane-Doe_x1Y", "Jane-Doe_x1Y")).toEqual([]);
    expect(issues("Jane-Doe_x1Z", "Jane-Doe_x1Y")).toEqual([
      "This slug is not valid. Use lowercase letters, numbers and single hyphens.",
    ]);
  });

  it("runs no later check on a refused slug", async () => {
    let checked = false;
    const schema = organizationSlugSchema().refine(() => {
      checked = true;
      return true;
    });
    expect((await schema.safeParseAsync("assets")).success).toBe(false);
    expect(checked).toBe(false);
    expect((await schema.safeParseAsync("Acme")).success).toBe(false);
    expect((await schema.safeParseAsync("")).success).toBe(false);
    expect(checked).toBe(false);
    expect((await schema.safeParseAsync("acme")).success).toBe(true);
    expect(checked).toBe(true);
  });

  it("keeps the slug format", () => {
    expect(issues("")).not.toEqual([]);
    expect(issues("Acme")).not.toEqual([]);
    expect(issues("acme_")).not.toEqual([]);
    expect(issues("-acme")).not.toEqual([]);
  });
});

const MALFORMED = [
  "",
  "Acme",
  "acme_",
  "-acme",
  "acme-",
  "acme--team",
  "acme team",
  "acme.io",
  "zoë",
];

describe("organization slug format", () => {
  it.each(["acme", "acme-2", "a1-b2-c3", "0"])("%s is valid", (slug) => {
    expect(isValidOrganizationSlug(slug)).toBe(true);
    expect(organizationSlugError(slug)).toBeUndefined();
  });

  it.each(MALFORMED)("%j is malformed", (slug) => {
    expect(isValidOrganizationSlug(slug)).toBe(false);
    expect(organizationSlugError(slug)).toEqual({
      code: "ORGANIZATION_SLUG_INVALID",
      message:
        "This slug is not valid. Use lowercase letters, numbers and single hyphens.",
    });
  });

  it("names a reserved slug reserved, whatever its format", () => {
    for (const slug of ["assets", "Login", "_serverFn", "robots.txt"]) {
      expect(organizationSlugError(slug)?.code, slug).toBe(
        "ORGANIZATION_SLUG_RESERVED",
      );
    }
  });

  it("is the forms' rule", () => {
    for (const slug of [...MALFORMED, "acme", "acme-2", "x-1"]) {
      expect(organizationSlugSchema().safeParse(slug).success, slug).toBe(
        isValidOrganizationSlug(slug),
      );
    }
  });
});

describe("defaultOrganizationSlug", () => {
  it.each([
    ["Jane Doe", "jane-doe"],
    ["Zoë O'Brien", "zoe-obrien"],
    ["  --Ops__Team--  ", "opsteam"],
    ["Login", "login"],
    ["", "org"],
    ["   ", "org"],
    ["李小龍", "org"],
    ["😀", "org"],
  ])("%j: %s and a random suffix", (name, base) => {
    const slug = defaultOrganizationSlug(name);
    expect(slug).toMatch(new RegExp(`^${base}-[a-z0-9]{9}$`));
    expect(organizationSlugError(slug)).toBeUndefined();
  });

  it("varies the suffix", () => {
    const slugs = new Set(
      Array.from({ length: 50 }, () => defaultOrganizationSlug("Acme")),
    );
    expect(slugs.size).toBe(50);
  });
});
