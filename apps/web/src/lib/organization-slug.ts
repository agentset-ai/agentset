/**
 * Organization slugs are the dashboard's first path segment
 * (`/<slug>/...`): lower-case words of letters and digits joined by single
 * hyphens (route matching ignores case), none equal to another first
 * segment (that organization's dashboard would be unreachable). Refused on
 * create and on rename by the organization hooks in lib/auth.ts, which let
 * an organization keep the slug it has (even one from before these rules),
 * and by the create and settings forms. Client-safe.
 */
import { customAlphabet } from "nanoid";
import { z } from "zod/v4";

import { toSlug } from "@agentset/utils";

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

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const isValidOrganizationSlug = (slug: string) =>
  SLUG_PATTERN.test(slug);

export const INVALID_ORGANIZATION_SLUG_ERROR = {
  code: "ORGANIZATION_SLUG_INVALID",
  message:
    "This slug is not valid. Use lowercase letters, numbers and single hyphens.",
} as const;

/**
 * Why no organization may take `slug` (be created with it, be renamed to
 * it), or undefined. Reserved first: it says more than the format does
 * (`Login`, `_serverFn`).
 */
export const organizationSlugError = (slug: string) => {
  if (isReservedOrganizationSlug(slug)) return RESERVED_ORGANIZATION_SLUG_ERROR;
  if (!isValidOrganizationSlug(slug)) return INVALID_ORGANIZATION_SLUG_ERROR;
  return undefined;
};

/**
 * The slug field of the create and settings forms. `currentSlug`: the
 * organization's own, which it may keep even when reserved or malformed,
 * as the hooks allow (most signup slugs from before these rules have
 * upper case or `_` in their suffix).
 */
export const organizationSlugSchema = (currentSlug?: string) =>
  z
    .string()
    .min(1)
    .refine(
      (slug) => slug === currentSlug || !isReservedOrganizationSlug(slug),
      { message: RESERVED_ORGANIZATION_SLUG_ERROR.message, abort: true },
    )
    .refine(
      (slug) => slug === currentSlug || isValidOrganizationSlug(slug),
      // no availability check after either
      { message: INVALID_ORGANIZATION_SLUG_ERROR.message, abort: true },
    );

const slugSuffix = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 9);

/**
 * A new user's first organization: the slug of their name (`org` when no
 * letter or digit of it is kept) and a random suffix, so never reserved.
 */
export const defaultOrganizationSlug = (name: string) =>
  `${toSlug(name) || "org"}-${slugSuffix()}`;
