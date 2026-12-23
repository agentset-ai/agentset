import type { ContractCase } from "../types";

export const NS = "/v1/namespace/nsdocs";
export const JSON_HEADERS = { "content-type": "application/json" };

/** A JSON body sent as-is (exact bytes are part of the case). */
export const json = (value: unknown) => JSON.stringify(value);

export const INVALID_JSON =
  "Invalid JSON format in request body. Please ensure the request body is a valid JSON object.";

type Base = Pick<ContractCase, "method" | "path">;

/** Malformed bodies an endpoint that reads JSON must answer with 400/422. */
export const malformedBodyCases = (base: Base): ContractCase[] => [
  {
    ...base,
    name: "malformed-json",
    title: "malformed JSON -> 400",
    headers: JSON_HEADERS,
    body: '{"name":',
  },
  {
    ...base,
    name: "empty-body",
    title: "empty body -> 400 invalid JSON",
    headers: JSON_HEADERS,
    body: "",
  },
  {
    ...base,
    name: "json-null",
    title: "JSON null -> 422 with root path",
    headers: JSON_HEADERS,
    body: "null",
  },
  {
    ...base,
    name: "json-array",
    title: "JSON array -> 422 with root path",
    headers: JSON_HEADERS,
    body: "[1]",
  },
];

/** Operations without a body ignore whatever SDKs send (R:PA §8#9). */
export const ignoredBodyCases = (base: Base): ContractCase[] => [
  {
    ...base,
    name: "junk-body-ignored",
    title: "malformed JSON body is ignored",
    headers: JSON_HEADERS,
    body: "{junk",
  },
  {
    ...base,
    name: "sdk-options-body-ignored",
    title: "JSON body (TS SDK sends its options) is ignored",
    headers: JSON_HEADERS,
    body: json({ timeoutMs: 1000, retries: { strategy: "none" } }),
  },
];

/**
 * Namespace pipeline checks (R:PA §2.3): another org's, a DELETING or an
 * unknown namespace is 401; the tenant header and rate limit run first.
 */
export const namespaceAccessCases = (
  method: string,
  subPath: string,
  body?: string,
): ContractCase[] => {
  const withBody = body === undefined ? {} : { headers: JSON_HEADERS, body };
  return [
    {
      name: "other-org-namespace",
      title: "another org's namespace -> 401",
      method,
      path: `/v1/namespace/nsother${subPath}`,
      ...withBody,
    },
    {
      name: "deleting-namespace",
      title: "DELETING namespace -> 401",
      method,
      path: `/v1/namespace/nsdeleting${subPath}`,
      ...withBody,
    },
    {
      name: "unknown-namespace",
      title: "unknown namespace -> 401 (not 404)",
      method,
      path: `/v1/namespace/ns_nsmissing${subPath}`,
      ...withBody,
    },
    {
      name: "invalid-tenant",
      title: "invalid x-tenant-id -> 400 with rate limit headers",
      method,
      path: `/v1/namespace/nsdocs${subPath}`,
      ...withBody,
      headers: { ...withBody.headers, "x-tenant-id": "bad tenant!" },
    },
    {
      name: "rate-limited",
      title: "rate limited org -> 429 before anything else",
      method,
      path: `/v1/namespace/nslimited${subPath}`,
      auth: "limited",
      ...withBody,
    },
    {
      name: "no-auth",
      title: "no Authorization header -> 401",
      method,
      path: `/v1/namespace/nsdocs${subPath}`,
      auth: null,
      ...withBody,
    },
  ];
};
