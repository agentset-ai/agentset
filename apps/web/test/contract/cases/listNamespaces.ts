import type { OperationCases } from "../types";

const base = { method: "GET", path: "/v1/namespace" } as const;

export const listNamespaces: OperationCases = {
  op: "listNamespaces",
  cases: [
    {
      ...base,
      name: "ok",
      title: "lists the org's namespaces oldest first, DELETING included",
      ref: "B-5",
    },
    {
      ...base,
      name: "free-org",
      title: "another org sees its own",
      auth: "free",
    },
    {
      ...base,
      name: "remaining-counts-down",
      title: "rate limit remaining reflects earlier requests",
      prime: [base, base],
    },
    {
      ...base,
      name: "no-auth",
      title: "no Authorization header -> 401",
      auth: null,
    },
    {
      ...base,
      name: "empty-auth-header",
      title: "empty Authorization header -> 401",
      auth: { header: "" },
    },
    {
      ...base,
      name: "not-bearer",
      title: "non-Bearer scheme -> 400 misconfigured header",
      auth: { header: "Token {key:pro}" },
    },
    {
      ...base,
      name: "lowercase-bearer",
      title: "lowercase bearer -> 400 (includes, case-sensitive)",
      auth: { header: "bearer {key:pro}" },
    },
    {
      ...base,
      name: "bearer-double-space",
      title: "two spaces after Bearer -> key with a leading space -> 401",
      auth: { header: "Bearer  {key:pro}" },
    },
    {
      ...base,
      name: "unknown-key",
      title: "unknown key -> 401",
      auth: "unknownKey",
    },
    {
      ...base,
      name: "unprefixed-key",
      title: "key without the agentset_ prefix -> 401 (looked up as is)",
      auth: { header: "Bearer someotherkey" },
    },
    {
      ...base,
      name: "bearer-not-first",
      title: "'Bearer ' anywhere in the header counts; the rest is the key",
      auth: { header: "Basic Bearer {key:pro}" },
    },
    {
      ...base,
      name: "other-region-key",
      title: "key issued by the other region -> 401 with its API host",
      auth: "otherRegion",
    },
    {
      ...base,
      name: "rate-limited",
      title: "apiRatelimit 0 -> 429 with rate limit headers",
      auth: "limited",
    },
    {
      ...base,
      name: "invalid-tenant",
      title: "invalid x-tenant-id -> 400 even on routes without tenants",
      headers: { "x-tenant-id": "bad tenant!" },
    },
    {
      ...base,
      name: "empty-tenant",
      title: "empty x-tenant-id -> 400",
      headers: { "x-tenant-id": "" },
    },
    {
      ...base,
      name: "tenant-64-chars",
      title: "64-char tenant id is valid",
      headers: { "x-tenant-id": "t".repeat(64) },
    },
    {
      ...base,
      name: "tenant-65-chars",
      title: "65-char tenant id -> 400",
      headers: { "x-tenant-id": "t".repeat(65) },
    },
  ],
};
