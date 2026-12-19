import type { ZodOpenApiOverride } from "zod-openapi";
import { regexes } from "zod/v4";

/**
 * Keeps the published spec in the JSON Schema spelling of zod 4.3, which the
 * committed specs and the generated SDKs were built from:
 *
 * - zod 4.5 folds `anyOf: [{ type: X }, { type: "null" }]` into
 *   `type: [X, "null"]`. A marker on a bare branch keeps the union as it is;
 *   `stripSpellingMarkers` removes the markers from the finished document.
 * - zod 4.6 spells the email pattern without lookaheads. It accepts the same
 *   addresses, so the spec keeps the old pattern text.
 */
const KEEP_UNION = "x-agentset-keep-union";

const LEGACY_EMAIL_PATTERN = String.raw`^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$`;

const isBareType = (branch: unknown): branch is Record<string, unknown> =>
  typeof branch === "object" &&
  branch !== null &&
  Object.keys(branch).length === 1 &&
  "type" in branch;

export const keepZod43Spelling: ZodOpenApiOverride = ({ jsonSchema }) => {
  const anyOf: unknown = jsonSchema.anyOf;
  if (Array.isArray(anyOf)) {
    for (const branch of anyOf) {
      if (isBareType(branch)) branch[KEEP_UNION] = true;
    }
  }
  if (
    jsonSchema.format === "email" &&
    jsonSchema.pattern === regexes.email.source
  ) {
    jsonSchema.pattern = LEGACY_EMAIL_PATTERN;
  }
};

export const stripSpellingMarkers = <T>(value: T): T => {
  if (Array.isArray(value)) {
    for (const item of value) stripSpellingMarkers(item);
  } else if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    delete record[KEEP_UNION];
    for (const child of Object.values(record)) stripSpellingMarkers(child);
  }
  return value;
};
