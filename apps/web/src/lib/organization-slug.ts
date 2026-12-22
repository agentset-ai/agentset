/**
 * Organization slugs are the dashboard's first path segment
 * (`/<slug>/...`); a slug equal to another first segment leaves that
 * organization's dashboard unreachable. Refused on create and on rename
 * (the auth hook in lib/auth-core.ts, the create and settings forms); an
 * organization that already has one keeps it. Client-safe.
 */
import { z } from "zod/v4";

/**
 * First path segments that are not the dashboard. The routes: every
 * top-level route of src/routes (test/organization-slug.test.ts fails on
 * one missing here). The rest never reach the route tree.
 */
const RESERVED = [
  // routes
  "__blocked",
  "_hosting",
  "_next",
  "_proxy",
  "api",
  "create-organization",
  "icons",
  "invitation",
  "login",
  "manifest.webmanifest",
  "openapi.json",
  "profile",
  "robots.txt",
  "sitemap.xml",
  // public/
  "favicon.ico",
  // path-mode hostings (lib/host-rewrite.ts), Vite's build assets (served
  // by the CDN), server functions
  "a",
  "assets",
  "_serverFn",
];

/** Lower case: route matching ignores case. */
export const RESERVED_ORGANIZATION_SLUGS: ReadonlySet<string> = new Set(
  RESERVED.map((slug) => slug.toLowerCase()),
);

export const isReservedOrganizationSlug = (slug: string) =>
  RESERVED_ORGANIZATION_SLUGS.has(slug.toLowerCase());

export const RESERVED_ORGANIZATION_SLUG_ERROR = {
  code: "ORGANIZATION_SLUG_RESERVED",
  message: "This slug is reserved. Choose another one.",
} as const;

/**
 * The slug field of the create and settings forms. `currentSlug`: the
 * organization's own, which it may keep even when reserved.
 */
export const organizationSlugSchema = (currentSlug?: string) =>
  z
    .string()
    .min(1)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .refine(
      (slug) => slug === currentSlug || !isReservedOrganizationSlug(slug),
      // no availability check after it
      { message: RESERVED_ORGANIZATION_SLUG_ERROR.message, abort: true },
    );
