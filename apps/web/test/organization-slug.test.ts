import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  isReservedOrganizationSlug,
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

  it("lets an organization keep the reserved slug it has", () => {
    expect(issues("assets", "assets")).toEqual([]);
    expect(issues("login", "assets")).toEqual([
      "This slug is reserved. Choose another one.",
    ]);
  });

  it("runs no later check on a reserved slug", async () => {
    let checked = false;
    const schema = organizationSlugSchema().refine(() => {
      checked = true;
      return true;
    });
    expect((await schema.safeParseAsync("assets")).success).toBe(false);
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
