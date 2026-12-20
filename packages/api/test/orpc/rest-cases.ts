/**
 * The compatibility spike's REST cases for the public API boundary, with
 * what legacy answers. Expected bodies come from the legacy pieces
 * themselves (zod schemas, handleApiError, paginateResults) or are the exact
 * legacy texts.
 */
import type { z } from "zod/v4";
import { expect } from "vitest";

import { encodeCursor } from "@agentset/api-contract/cursor";

import type { Boundary } from "./harness";
import * as fake from "./fake";
import { BAD_OUTPUT_NAME } from "./harness";

export type Mount = "api" | "root";
export const MOUNTS: Mount[] = ["api", "root"];

export const urlFor = (mount: Mount, path: string) =>
  mount === "api"
    ? `http://localhost:3000/api${path}`
    : `http://api.localhost:3000${path}`;

const DOC = "https://docs.agentset.ai/api-reference/errors#";
const errBody = (code: string, message: string, anchor: string) =>
  JSON.stringify({
    success: false,
    error: { code, message, doc_url: DOC + anchor },
  });
const INVALID_JSON =
  "Invalid JSON format in request body. Please ensure the request body is a valid JSON object.";
const GENERIC_500 = errBody(
  "internal_server_error",
  "An internal server error occurred. Please contact our support if the problem persists.",
  "internal-server-error",
);
export const NOT_FOUND = errBody(
  "not_found",
  "The requested endpoint does not exist.",
  "not-found",
);

export const PRO = { authorization: "Bearer agentset_prokey" };
const FREE = { authorization: "Bearer agentset_freefull" };
const LIMITED = { authorization: "Bearer agentset_limited" };
const JSONH = { "content-type": "application/json" };

/** Rate-limit headers: limit and remaining (reset is fixed). */
type Rl = [limit: string, remaining: string];
const PRO_RL: Rl = ["600", "599"];
const FREE_RL: Rl = ["60", "59"];
const LIMITED_RL: Rl = ["0", "0"];

interface Expected {
  status: number;
  /** Exact body text. */
  body: string;
  rl: Rl | null;
  contentType?: string | null;
  allow?: string;
}

export interface Case {
  id: string;
  title: string;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
  expect: (b: Boundary) => Expected | Promise<Expected>;
}

const at = (n: number) => new Date(`2025-02-0${n}T10:00:00.000Z`);
const cursorOf = (n: number) =>
  encodeCursor({ id: `doc_d${n}`, createdAt: at(n) });
const encodedCursor = (n: number) => encodeURIComponent(cursorOf(n));

const docsPage =
  (
    ns: number[],
    pagination: { next?: number; prev?: number; hasMore?: boolean } = {},
  ) =>
  (b: Boundary): Expected => {
    const byId = new Map(fake.state.documents.map((d) => [d.id, d]));
    const data = ns.map((n) => {
      const d = byId.get(`d${n}`)!;
      return b.schemas.DocumentSchema.parse({
        ...d,
        id: `doc_${d.id}`,
        ingestJobId: `job_${d.ingestJobId}`,
      });
    });
    return {
      status: 200,
      body: JSON.stringify({
        success: true,
        data,
        pagination: {
          nextCursor: pagination.next ? cursorOf(pagination.next) : null,
          prevCursor: pagination.prev ? cursorOf(pagination.prev) : null,
          hasMore: pagination.hasMore ?? false,
        },
      }),
      rl: PRO_RL,
    };
  };

export const ALL_DOCS = docsPage([5, 4, 3, 2, 1], { prev: 5 });

/** What legacy answers when `schema.parseAsync(input)` throws. */
const zod422 =
  (pick: (s: Boundary["schemas"]) => z.ZodType, input: unknown, rl = PRO_RL) =>
  async (b: Boundary): Promise<Expected> => {
    const result = await pick(b.schemas).safeParseAsync(input);
    expect(result.success, "the oracle input must be invalid").toBe(false);
    const { error, status } = b.errors.handleApiError(result.error);
    return { status, body: JSON.stringify({ success: false, error }), rl };
  };

const fixed =
  (status: number, body: string, rl: Rl | null): Case["expect"] =>
  () => ({ status, body, rl });

const validJob = {
  payload: { type: "TEXT", text: "hello world" },
  config: { chunkSize: 512, metadata: { a: 1 } },
};

/** Legacy: createIngestJobSchema.parse → service → IngestJobSchema.parse. */
const createdJob =
  (body: unknown, tenantId?: string) =>
  (b: Boundary): Expected => {
    const data = b.schemas.createIngestJobSchema.parse(body);
    const job = fake.createIngestJob(data, { namespaceId: "nsA", tenantId });
    fake.resetState();
    return {
      status: 201,
      body: JSON.stringify({
        success: true,
        data: b.schemas.IngestJobSchema.parse({
          ...job,
          id: "job_jnew",
          namespaceId: "ns_nsA",
        }),
      }),
      rl: PRO_RL,
    };
  };

/** Legacy output, with the provider key masked for API keys since L2-09 (S-4). */
const namespaceOutput = (b: Boundary, over: Record<string, unknown> = {}) => {
  const namespace = fake.state.namespaces.find((n) => n.id === "nsA")!;
  return b.schemas.NamespaceSchema.parse({
    ...namespace,
    id: "ns_nsA",
    organizationId: "org_cpro1",
    embeddingConfig: { ...namespace.embeddingConfig, apiKey: "••••0001" },
    ...over,
  });
};

const okNamespace =
  (over: Record<string, unknown> = {}) =>
  (b: Boundary): Expected => ({
    status: 200,
    body: JSON.stringify({ success: true, data: namespaceOutput(b, over) }),
    rl: PRO_RL,
  });

export const DOCS = "/v1/namespace/nsA/documents";
const JOBS = "/v1/namespace/nsA/ingest-jobs";
export const NS = "/v1/namespace/nsA";

export const CASES: Case[] = [
  // A. list documents: envelope, pagination, query semantics
  {
    id: "A1",
    title: "list, defaults",
    method: "GET",
    path: DOCS,
    headers: PRO,
    expect: ALL_DOCS,
  },
  {
    id: "A2",
    title: "perPage=2: hasMore + nextCursor",
    method: "GET",
    path: `${DOCS}?perPage=2`,
    headers: PRO,
    expect: docsPage([5, 4], { next: 4, prev: 5, hasMore: true }),
  },
  {
    id: "A3",
    title: "cursor page 2 (url-encoded base64)",
    method: "GET",
    path: `${DOCS}?perPage=2&cursor=${encodedCursor(4)}`,
    headers: PRO,
    expect: docsPage([3, 2], { next: 2, prev: 3, hasMore: true }),
  },
  {
    id: "A3b",
    title: "backward cursor: the row next to the cursor (B-7)",
    method: "GET",
    path: `${DOCS}?perPage=1&cursorDirection=backward&cursor=${encodedCursor(2)}`,
    headers: PRO,
    expect: docsPage([3], { next: 3, prev: 3, hasMore: true }),
  },
  {
    id: "A4",
    title: "statuses CSV",
    method: "GET",
    path: `${DOCS}?statuses=COMPLETED,FAILED`,
    headers: PRO,
    expect: ALL_DOCS,
  },
  {
    id: "A5",
    title: "statuses CSV with spaces",
    method: "GET",
    path: `${DOCS}?statuses=%20QUEUED%20,%20FAILED%20`,
    headers: PRO,
    expect: docsPage([4, 2], { prev: 4 }),
  },
  {
    id: "A6",
    title: "repeated statuses add up (B-10)",
    method: "GET",
    path: `${DOCS}?statuses=COMPLETED&statuses=FAILED`,
    headers: PRO,
    expect: ALL_DOCS,
  },
  {
    id: "A6b",
    title: "repeated statuses and CSV add up (B-10)",
    method: "GET",
    path: `${DOCS}?statuses=QUEUED,COMPLETED&perPage=30&statuses=FAILED`,
    headers: PRO,
    expect: ALL_DOCS,
  },
  {
    id: "A7",
    title: "repeated perPage: last wins",
    method: "GET",
    path: `${DOCS}?perPage=5&perPage=1`,
    headers: PRO,
    expect: docsPage([5], { next: 5, prev: 5, hasMore: true }),
  },
  {
    id: "A7b",
    title: "repeated cursor: last wins",
    method: "GET",
    path: `${DOCS}?cursor=garbage&perPage=2&cursor=${encodedCursor(4)}`,
    headers: PRO,
    expect: docsPage([3, 2], { next: 2, prev: 3, hasMore: true }),
  },
  {
    id: "A8",
    title: "x-tenant-id filters",
    method: "GET",
    path: DOCS,
    headers: { ...PRO, "x-tenant-id": "t1" },
    expect: docsPage([5], { prev: 5 }),
  },
  {
    id: "A9",
    title: "invalid x-tenant-id: 400 + RL headers",
    method: "GET",
    path: DOCS,
    headers: { ...PRO, "x-tenant-id": "bad tenant!" },
    expect: fixed(
      400,
      errBody("bad_request", "Invalid tenant ID.", "bad-request"),
      PRO_RL,
    ),
  },
  {
    id: "A9b",
    title: "empty x-tenant-id: 400",
    method: "GET",
    path: DOCS,
    headers: { ...PRO, "x-tenant-id": "" },
    expect: fixed(
      400,
      errBody("bad_request", "Invalid tenant ID.", "bad-request"),
      PRO_RL,
    ),
  },
  {
    id: "A10",
    title: "bad status enum: 422",
    method: "GET",
    path: `${DOCS}?statuses=NOPE`,
    headers: PRO,
    expect: zod422((s) => s.getDocumentsSchema, { statuses: "NOPE" }),
  },
  {
    id: "A11",
    title: "perPage=abc: 422 NaN",
    method: "GET",
    path: `${DOCS}?perPage=abc`,
    headers: PRO,
    expect: fixed(
      422,
      errBody(
        "unprocessable_entity",
        "invalid_type: perPage: Invalid input: expected number, received NaN",
        "unprocessable-entity",
      ),
      PRO_RL,
    ),
  },
  {
    id: "A12",
    title: "perPage=0: 422 too_small",
    method: "GET",
    path: `${DOCS}?perPage=0`,
    headers: PRO,
    expect: zod422((s) => s.getDocumentsSchema, { perPage: "0" }),
  },
  {
    id: "A13",
    title: "bracket keys ignored",
    method: "GET",
    path: `${DOCS}?cursor%5Bx%5D=1&statuses%5B%5D=FAILED`,
    headers: PRO,
    expect: ALL_DOCS,
  },
  {
    id: "A13b",
    title: "huge bracket index ignored",
    method: "GET",
    path: `${DOCS}?foo%5B100000%5D=1`,
    headers: PRO,
    expect: ALL_DOCS,
  },
  {
    id: "A14",
    title: "invalid cursor: 422 (B-13)",
    method: "GET",
    path: `${DOCS}?cursor=!!!`,
    headers: PRO,
    expect: fixed(
      422,
      errBody(
        "unprocessable_entity",
        "custom: cursor: Invalid cursor",
        "unprocessable-entity",
      ),
      PRO_RL,
    ),
  },
  {
    id: "A14b",
    title: "non-integer perPage: 422 (B-13)",
    method: "GET",
    path: `${DOCS}?perPage=2.5`,
    headers: PRO,
    expect: fixed(
      422,
      errBody(
        "unprocessable_entity",
        "invalid_type: perPage: Invalid input: expected int, received number",
        "unprocessable-entity",
      ),
      PRO_RL,
    ),
  },
  {
    id: "A15",
    title: "ns_ and job_ prefixed ids",
    method: "GET",
    path: "/v1/namespace/ns_nsA/documents?ingestJobId=job_j1",
    headers: PRO,
    expect: ALL_DOCS,
  },
  {
    id: "A16",
    title: "no auth: 401, no RL headers",
    method: "GET",
    path: DOCS,
    expect: fixed(
      401,
      errBody("unauthorized", "Unauthorized: Invalid API key.", "unauthorized"),
      null,
    ),
  },
  {
    id: "A17",
    title: "rate limited: 429 + headers + #rate-limit_exceeded",
    method: "GET",
    path: "/v1/namespace/nsL/documents",
    headers: LIMITED,
    expect: fixed(
      429,
      errBody(
        "rate_limit_exceeded",
        "Too many requests.",
        "rate-limit_exceeded",
      ),
      LIMITED_RL,
    ),
  },
  {
    id: "A18",
    title: "another org's namespace: 401",
    method: "GET",
    path: "/v1/namespace/nsOther/documents",
    headers: PRO,
    expect: fixed(
      401,
      errBody(
        "unauthorized",
        "Unauthorized: You don't have access to this namespace.",
        "unauthorized",
      ),
      PRO_RL,
    ),
  },
  {
    id: "A18b",
    title: "DELETING namespace: 401",
    method: "GET",
    path: "/v1/namespace/nsDel/documents",
    headers: PRO,
    expect: fixed(
      401,
      errBody(
        "unauthorized",
        "Unauthorized: You don't have access to this namespace.",
        "unauthorized",
      ),
      PRO_RL,
    ),
  },
  {
    id: "A19",
    title: "plus decodes to a space",
    method: "GET",
    path: `${DOCS}?statuses=COMPLETED+`,
    headers: PRO,
    expect: docsPage([5, 3, 1], { prev: 5 }),
  },

  // B. create ingest job: 201, exact zod messages, body semantics
  {
    id: "B1",
    title: "create: 201",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify(validJob),
    expect: createdJob(validJob),
  },
  {
    id: "B2",
    title: "missing payload: 422",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: "{}",
    expect: zod422((s) => s.createIngestJobSchema, {}),
  },
  {
    id: "B3",
    title: "bad discriminator: invalid_union",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify({ payload: { type: "NOPE" } }),
    expect: fixed(
      422,
      errBody(
        "unprocessable_entity",
        "invalid_union: payload.type: Invalid input",
        "unprocessable-entity",
      ),
      PRO_RL,
    ),
  },
  {
    id: "B4",
    title: "config.chunkSize too small",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify({
      payload: { type: "TEXT", text: "x" },
      config: { chunkSize: 1 },
    }),
    expect: fixed(
      422,
      errBody(
        "unprocessable_entity",
        "too_small: config.chunkSize: Too small: expected number to be >=32",
        "unprocessable-entity",
      ),
      PRO_RL,
    ),
  },
  {
    id: "B4b",
    title: "nested array path",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify({
      payload: {
        type: "BATCH",
        items: [{ type: "FILE", fileUrl: "not a url" }],
      },
    }),
    expect: zod422((s) => s.createIngestJobSchema, {
      payload: {
        type: "BATCH",
        items: [{ type: "FILE", fileUrl: "not a url" }],
      },
    }),
  },
  {
    id: "B5",
    title: "form content-type with a JSON body (curl -d)",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, "content-type": "application/x-www-form-urlencoded" },
    body: JSON.stringify(validJob),
    expect: createdJob(validJob),
  },
  {
    id: "B6",
    title: "text/plain with a JSON body",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, "content-type": "text/plain" },
    body: JSON.stringify(validJob),
    expect: createdJob(validJob),
  },
  {
    id: "B6b",
    title: "multipart content-type with a JSON body",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, "content-type": "multipart/form-data; boundary=x" },
    body: JSON.stringify(validJob),
    expect: createdJob(validJob),
  },
  {
    id: "B7",
    title: "no content-type",
    method: "POST",
    path: JOBS,
    headers: PRO,
    body: JSON.stringify(validJob),
    expect: createdJob(validJob),
  },
  {
    id: "B8",
    title: "empty body: 400",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: "",
    expect: fixed(
      400,
      errBody("bad_request", INVALID_JSON, "bad-request"),
      PRO_RL,
    ),
  },
  {
    id: "B9",
    title: "malformed JSON: 400",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: '{"payload":',
    expect: fixed(
      400,
      errBody("bad_request", INVALID_JSON, "bad-request"),
      PRO_RL,
    ),
  },
  {
    id: "B10",
    title: "JSON null: root-path 422",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: "null",
    expect: fixed(
      422,
      errBody(
        "unprocessable_entity",
        "invalid_type: : Invalid input: expected object, received null",
        "unprocessable-entity",
      ),
      PRO_RL,
    ),
  },
  {
    id: "B11",
    title: "JSON array: root-path 422",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: "[1]",
    expect: zod422((s) => s.createIngestJobSchema, [1]),
  },
  {
    id: "B12",
    title: "unique violation: 409",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify({
      payload: { type: "TEXT", text: "x" },
      externalId: "dup",
    }),
    expect: fixed(
      409,
      errBody(
        "conflict",
        'The external ID "dup" is already in use.',
        "conflict",
      ),
      PRO_RL,
    ),
  },
  {
    id: "B13",
    title: "unknown error: generic 500 (RT-S9)",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify({
      payload: { type: "TEXT", text: fake.UNKNOWN_ERROR_TEXT },
    }),
    expect: fixed(500, GENERIC_500, PRO_RL),
  },
  {
    id: "B14",
    title: "free pages quota (429) before the body",
    method: "POST",
    path: "/v1/namespace/nsF/ingest-jobs",
    headers: { ...FREE, ...JSONH },
    body: "{}",
    expect: fixed(
      429,
      errBody(
        "rate_limit_exceeded",
        "You've reached your  limit of 1000 pages on the Free plan. Please upgrade to add more pages.",
        "rate-limit_exceeded",
      ),
      FREE_RL,
    ),
  },
  {
    id: "B14b",
    title: "free pages quota before malformed JSON",
    method: "POST",
    path: "/v1/namespace/nsF/ingest-jobs",
    headers: { ...FREE, ...JSONH },
    body: "{oops",
    expect: fixed(
      429,
      errBody(
        "rate_limit_exceeded",
        "You've reached your  limit of 1000 pages on the Free plan. Please upgrade to add more pages.",
        "rate-limit_exceeded",
      ),
      FREE_RL,
    ),
  },
  {
    id: "B15",
    title: "tenant stored on create",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH, "x-tenant-id": "t1" },
    body: JSON.stringify(validJob),
    expect: createdJob(validJob, "t1"),
  },
  {
    id: "B16",
    title: "unknown body keys stripped; path wins",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify({
      payload: { type: "TEXT", text: "x" },
      foo: 1,
      namespaceId: "nsOther",
    }),
    expect: createdJob({ payload: { type: "TEXT", text: "x" } }),
  },
  {
    id: "B17",
    title: "search quota (429) before the body",
    method: "POST",
    path: "/v1/namespace/nsF/search",
    headers: { ...FREE, ...JSONH },
    body: "{oops",
    expect: fixed(
      429,
      errBody(
        "rate_limit_exceeded",
        "You've reached your monthly limit of 1000 retrievals on the Free plan. Please upgrade to add more retrievals.",
        "rate-limit_exceeded",
      ),
      FREE_RL,
    ),
  },

  // C. which check answers first
  {
    id: "C1",
    title: "no auth + malformed: 401",
    method: "POST",
    path: JOBS,
    headers: JSONH,
    body: "{oops",
    expect: fixed(
      401,
      errBody("unauthorized", "Unauthorized: Invalid API key.", "unauthorized"),
      null,
    ),
  },
  {
    id: "C2",
    title: "non-Bearer header + malformed: 400",
    method: "POST",
    path: JOBS,
    headers: { authorization: "Token x", ...JSONH },
    body: "{oops",
    expect: fixed(
      400,
      errBody(
        "bad_request",
        "Misconfigured authorization header. Did you forget to add 'Bearer '?",
        "bad-request",
      ),
      null,
    ),
  },
  {
    id: "C3",
    title: "EU key on US + malformed: 401 region",
    method: "POST",
    path: JOBS,
    headers: { authorization: "Bearer agentset_eu_abc", ...JSONH },
    body: "{oops",
    expect: fixed(
      401,
      errBody(
        "unauthorized",
        "This API key belongs to the EU region; use https://api.eu.agentset.ai",
        "unauthorized",
      ),
      null,
    ),
  },
  {
    id: "C4",
    title: "unknown key + malformed: 401",
    method: "POST",
    path: JOBS,
    headers: { authorization: "Bearer agentset_nope", ...JSONH },
    body: "{oops",
    expect: fixed(
      401,
      errBody("unauthorized", "Unauthorized: Invalid API key.", "unauthorized"),
      null,
    ),
  },
  {
    id: "C5",
    title: "rate limited + malformed: 429",
    method: "POST",
    path: "/v1/namespace/nsL/ingest-jobs",
    headers: { ...LIMITED, ...JSONH },
    body: "{oops",
    expect: fixed(
      429,
      errBody(
        "rate_limit_exceeded",
        "Too many requests.",
        "rate-limit_exceeded",
      ),
      LIMITED_RL,
    ),
  },
  {
    id: "C6",
    title: "invalid tenant + malformed: 400 tenant",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH, "x-tenant-id": "!!" },
    body: "{oops",
    expect: fixed(
      400,
      errBody("bad_request", "Invalid tenant ID.", "bad-request"),
      PRO_RL,
    ),
  },
  {
    id: "C7",
    title: "foreign namespace + malformed: 401",
    method: "POST",
    path: "/v1/namespace/nsOther/ingest-jobs",
    headers: { ...PRO, ...JSONH },
    body: "{oops",
    expect: fixed(
      401,
      errBody(
        "unauthorized",
        "Unauthorized: You don't have access to this namespace.",
        "unauthorized",
      ),
      PRO_RL,
    ),
  },
  {
    id: "C8",
    title: "valid auth + malformed: 400 + RL headers",
    method: "POST",
    path: JOBS,
    headers: { ...PRO, ...JSONH },
    body: "{oops",
    expect: fixed(
      400,
      errBody("bad_request", INVALID_JSON, "bad-request"),
      PRO_RL,
    ),
  },
  {
    id: "C9",
    title: "no auth + invalid body: 401",
    method: "POST",
    path: JOBS,
    headers: JSONH,
    body: "{}",
    expect: fixed(
      401,
      errBody("unauthorized", "Unauthorized: Invalid API key.", "unauthorized"),
      null,
    ),
  },
  {
    id: "C10",
    title: "foreign namespace + invalid body: 401",
    method: "POST",
    path: "/v1/namespace/nsOther/ingest-jobs",
    headers: { ...PRO, ...JSONH },
    body: "{}",
    expect: fixed(
      401,
      errBody(
        "unauthorized",
        "Unauthorized: You don't have access to this namespace.",
        "unauthorized",
      ),
      PRO_RL,
    ),
  },
  {
    id: "C11",
    title: "no auth + invalid query: 401",
    method: "GET",
    path: `${DOCS}?perPage=abc`,
    expect: fixed(
      401,
      errBody("unauthorized", "Unauthorized: Invalid API key.", "unauthorized"),
      null,
    ),
  },
  {
    id: "C12",
    title: "session cookie on REST: 401 (API keys only)",
    method: "GET",
    path: DOCS,
    headers: fake.sessionCookie("owner"),
    expect: fixed(
      401,
      errBody("unauthorized", "Unauthorized: Invalid API key.", "unauthorized"),
      null,
    ),
  },

  // E. delete namespace: 200 + body (B-1), body ignored
  {
    id: "E1",
    title: "DELETE: 200 + envelope + RL headers",
    method: "DELETE",
    path: NS,
    headers: PRO,
    expect: okNamespace(),
  },
  {
    id: "E2",
    title: "DELETE ignores a junk body",
    method: "DELETE",
    path: NS,
    headers: { ...PRO, ...JSONH },
    body: "{junk",
    expect: okNamespace(),
  },
  {
    id: "E3",
    title: "DELETE another org's namespace: 401",
    method: "DELETE",
    path: "/v1/namespace/nsOther",
    headers: PRO,
    expect: fixed(
      401,
      errBody(
        "unauthorized",
        "Unauthorized: You don't have access to this namespace.",
        "unauthorized",
      ),
      PRO_RL,
    ),
  },

  // F. PATCH + hidden PUT alias
  {
    id: "F1",
    title: "PATCH",
    method: "PATCH",
    path: NS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify({ name: "New" }),
    expect: okNamespace({ name: "New" }),
  },
  {
    id: "F2",
    title: "PUT alias",
    method: "PUT",
    path: NS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify({ name: "New" }),
    expect: okNamespace({ name: "New" }),
  },
  {
    id: "F3",
    title: "PATCH empty name: 422",
    method: "PATCH",
    path: NS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify({ name: "" }),
    expect: zod422((s) => s.updateNamespaceSchema, { name: "" }),
  },
  {
    id: "F7",
    title: "invalid output: 422 (legacy parse parity)",
    method: "PATCH",
    path: NS,
    headers: { ...PRO, ...JSONH },
    body: JSON.stringify({ name: BAD_OUTPUT_NAME }),
    expect: async (b) =>
      zod422((s) => s.NamespaceSchema, {
        ...namespaceOutput(b, { name: BAD_OUTPUT_NAME }),
        createdAt: "not a date",
      })(b),
  },
  {
    id: "F8",
    title: "PUT malformed: 400",
    method: "PUT",
    path: NS,
    headers: { ...PRO, ...JSONH },
    body: "nope",
    expect: fixed(
      400,
      errBody("bad_request", INVALID_JSON, "bad-request"),
      PRO_RL,
    ),
  },
  {
    id: "F9",
    title: "PATCH {}: unchanged",
    method: "PATCH",
    path: NS,
    headers: { ...PRO, ...JSONH },
    body: "{}",
    expect: okNamespace(),
  },

  // H. what the mount answers itself
  {
    id: "H1",
    title: "unknown path: JSON 404 (M-1)",
    method: "GET",
    path: "/v1/nope",
    headers: PRO,
    expect: () => ({
      status: 404,
      body: NOT_FOUND,
      rl: null,
      contentType: "application/json",
    }),
  },
  {
    id: "H2",
    title: "unknown sub-resource: JSON 404",
    method: "GET",
    path: "/v1/namespace/nsA/unknown",
    headers: PRO,
    expect: () => ({
      status: 404,
      body: NOT_FOUND,
      rl: null,
      contentType: "application/json",
    }),
  },
  {
    id: "H3",
    title: "wrong method: 405, empty body, Allow (M-16)",
    method: "POST",
    path: DOCS,
    headers: PRO,
    expect: () => ({
      status: 405,
      body: "",
      rl: null,
      contentType: null,
      allow: "GET, HEAD, OPTIONS",
    }),
  },
  {
    id: "H4",
    title: "OPTIONS: 204 + Allow",
    method: "OPTIONS",
    path: NS,
    headers: PRO,
    expect: () => ({
      status: 204,
      body: "",
      rl: null,
      contentType: null,
      allow: "DELETE, GET, HEAD, OPTIONS, PATCH, PUT",
    }),
  },
  {
    id: "H5",
    title: "HEAD runs GET without the body",
    method: "HEAD",
    path: DOCS,
    headers: PRO,
    expect: () => ({
      status: 200,
      body: "",
      rl: PRO_RL,
      contentType: "application/json",
    }),
  },
  {
    id: "H6",
    title: "HEAD on an unknown path: 404",
    method: "HEAD",
    path: "/v1/nope",
    expect: () => ({
      status: 404,
      body: "",
      rl: null,
      contentType: "application/json",
    }),
  },
  {
    id: "H7",
    title: "an internal procedure's key path: JSON 404",
    method: "POST",
    path: "/v1/internal/ping",
    headers: PRO,
    expect: () => ({
      status: 404,
      body: NOT_FOUND,
      rl: null,
      contentType: "application/json",
    }),
  },
  {
    id: "H7b",
    title: "an internal procedure's default route at the mount root: JSON 404",
    method: "POST",
    path: "/internal/ping",
    headers: PRO,
    expect: () => ({
      status: 404,
      body: NOT_FOUND,
      rl: null,
      contentType: "application/json",
    }),
  },
  {
    id: "H8",
    title: "a public procedure's key path: JSON 404",
    method: "POST",
    path: "/v1/public/namespaces/list",
    headers: PRO,
    expect: () => ({
      status: 404,
      body: NOT_FOUND,
      rl: null,
      contentType: "application/json",
    }),
  },
  {
    id: "H9",
    title: "an RPC path under the REST mount: JSON 404",
    method: "POST",
    path: "/v1/rpc/internal/ping",
    headers: { ...PRO, ...JSONH },
    body: '{"json":null}',
    expect: () => ({
      status: 404,
      body: NOT_FOUND,
      rl: null,
      contentType: "application/json",
    }),
  },
];

export interface Observed {
  status: number;
  body: string;
  contentType: string | null;
  rl: Rl | null;
  retryAfter: string | null;
  reset: string | null;
  allow: string | null;
}

export const observe = async (response: Response): Promise<Observed> => {
  const limit = response.headers.get("x-ratelimit-limit");
  const remaining = response.headers.get("x-ratelimit-remaining");
  return {
    status: response.status,
    body: await response.text(),
    contentType: response.headers.get("content-type"),
    rl: limit === null || remaining === null ? null : [limit, remaining],
    retryAfter: response.headers.get("retry-after"),
    reset: response.headers.get("x-ratelimit-reset"),
    allow: response.headers.get("allow"),
  };
};

export const request = (c: Case, mount: Mount) =>
  new Request(urlFor(mount, c.path), {
    method: c.method,
    headers: c.headers,
    body: c.body,
  });

/** Every check of a case; empty when it passes. */
export const failedChecks = async (
  b: Boundary,
  handle: (request: Request) => Promise<Response>,
  c: Case,
  mount: Mount,
) => {
  fake.resetState();
  const expected = await c.expect(b);
  fake.resetState();
  const actual = await observe(await handle(request(c, mount)));
  const failed: string[] = [];
  if (actual.status !== expected.status) failed.push("status");
  if (actual.body !== expected.body) failed.push("body");
  const contentType =
    expected.contentType === undefined
      ? "application/json"
      : expected.contentType;
  if (actual.contentType !== contentType) failed.push("contentType");
  if (JSON.stringify(actual.rl) !== JSON.stringify(expected.rl)) {
    failed.push("rateLimit");
  }
  const reset = expected.rl ? String(fake.FIXED_RESET) : null;
  if (actual.reset !== reset || actual.retryAfter !== reset) {
    failed.push("reset");
  }
  if ((expected.allow ?? null) !== actual.allow) failed.push("allow");
  return { failed, expected, actual };
};
