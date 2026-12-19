import type { OperationCases } from "../types";
import {
  json,
  JSON_HEADERS,
  malformedBodyCases,
  namespaceAccessCases,
  NS,
} from "./helpers";

// Not reachable, so no case: "Invalid payload" (INVALID_PAYLOAD from
// services/ingest-jobs/create.ts). The request schema admits only payload
// types the service handles.
const path = `${NS}/ingest-jobs`;
const base = { method: "POST", path, headers: JSON_HEADERS } as const;
const textJob = {
  payload: { type: "TEXT", text: "hello world" },
  config: { chunkSize: 512, metadata: { a: 1 } },
};

export const createIngestJob: OperationCases = {
  op: "createIngestJob",
  cases: [
    {
      ...base,
      name: "text",
      title: "TEXT -> 201; queues the job (pro priority), webhook, counters",
      body: json(textJob),
    },
    {
      ...base,
      name: "name-and-external-id",
      title: "name and externalId are stored",
      body: json({ ...textJob, name: "Release notes", externalId: "ext-new" }),
    },
    {
      ...base,
      name: "external-id-taken",
      title: "externalId already used in the namespace -> 409",
      body: json({ ...textJob, externalId: "ext-handbook" }),
    },
    {
      ...base,
      name: "text-drops-file-options",
      title: "TEXT drops file-only and deprecated config fields",
      body: json({
        payload: { type: "TEXT", text: "hello", fileName: "hello.txt" },
        config: {
          mode: "accurate",
          chunkSize: 256,
          chunkOverlap: 20,
          disableImageCaptions: true,
          forceOcr: true,
        },
      }),
    },
    {
      ...base,
      name: "file-url",
      title: "FILE keeps file options",
      body: json({
        payload: {
          type: "FILE",
          fileUrl: "https://files.example.test/guide.pdf",
          fileName: "guide.pdf",
        },
        config: { mode: "accurate", disableImageCaptions: true },
      }),
    },
    {
      ...base,
      name: "managed-file",
      title: "MANAGED_FILE in the namespace's folder",
      body: json({
        payload: { type: "MANAGED_FILE", key: "namespaces/nsdocs/report.pdf" },
      }),
    },
    {
      ...base,
      name: "managed-file-missing",
      title: "MANAGED_FILE that was never uploaded -> 400",
      body: json({
        payload: { type: "MANAGED_FILE", key: "namespaces/nsdocs/missing.pdf" },
      }),
    },
    {
      ...base,
      name: "managed-file-other-namespace",
      title: "MANAGED_FILE outside the namespace's folder -> 400",
      body: json({
        payload: { type: "MANAGED_FILE", key: "namespaces/nsother/report.pdf" },
      }),
    },
    {
      ...base,
      name: "batch",
      title: "BATCH dedupes FILE urls and MANAGED_FILE keys",
      body: json({
        payload: {
          type: "BATCH",
          items: [
            { type: "TEXT", text: "first" },
            { type: "FILE", fileUrl: "https://files.example.test/a.pdf" },
            { type: "FILE", fileUrl: "https://files.example.test/a.pdf" },
            { type: "MANAGED_FILE", key: "namespaces/nsdocs/notes.pdf" },
            { type: "MANAGED_FILE", key: "namespaces/nsdocs/notes.pdf" },
          ],
        },
      }),
    },
    {
      ...base,
      name: "batch-missing-file",
      title: "BATCH with a missing managed file -> 400",
      body: json({
        payload: {
          type: "BATCH",
          items: [
            { type: "TEXT", text: "first" },
            { type: "MANAGED_FILE", key: "namespaces/nsdocs/missing.pdf" },
          ],
        },
      }),
    },
    {
      ...base,
      name: "crawl",
      title: "CRAWL is stored verbatim",
      body: json({
        payload: {
          type: "CRAWL",
          url: "https://www.example.test/docs",
          maxDepth: 2,
          limit: 10,
        },
      }),
    },
    {
      ...base,
      name: "youtube",
      title: "YOUTUBE: US 201, EU 422 (not offered)",
      body: json({
        payload: {
          type: "YOUTUBE",
          urls: ["https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
        },
      }),
    },
    {
      ...base,
      name: "tenant",
      title: "x-tenant-id is stored on the job",
      headers: { ...JSON_HEADERS, "x-tenant-id": "t1" },
      body: json(textJob),
    },
    {
      ...base,
      name: "unknown-keys-stripped",
      title: "unknown body keys are ignored",
      body: json({
        payload: { type: "TEXT", text: "x" },
        foo: 1,
        namespaceId: "nsother",
      }),
    },
    {
      ...base,
      name: "free-plan",
      title: "free org under its page limit -> 201 (free priority)",
      path: "/v1/namespace/nsfree/ingest-jobs",
      auth: "free",
      body: json(textJob),
    },
    {
      ...base,
      name: "free-accurate-mode",
      title: "accurate mode on the free plan -> 400 (TEXT too)",
      path: "/v1/namespace/nsfree/ingest-jobs",
      auth: "free",
      body: json({
        payload: { type: "TEXT", text: "x" },
        config: { mode: "accurate" },
      }),
    },
    {
      ...base,
      name: "pages-quota",
      title:
        "free page limit reached -> 429 (double space) before body validation",
      path: "/v1/namespace/nsfull/ingest-jobs",
      auth: "full",
      body: "{}",
    },
    {
      ...base,
      name: "enterprise",
      title: "enterprise jobs carry no queue priority",
      path: "/v1/namespace/nsenterprise/ingest-jobs",
      auth: "enterprise",
      body: json(textJob),
    },
    {
      ...base,
      name: "missing-payload",
      title: "missing payload -> 422",
      body: "{}",
    },
    {
      ...base,
      name: "bad-payload-type",
      title: "unknown payload type -> 422 invalid_union",
      body: json({ payload: { type: "NOPE" } }),
    },
    {
      ...base,
      name: "chunk-size-too-small",
      title: "config.chunkSize < 32 -> 422",
      body: json({
        payload: { type: "TEXT", text: "x" },
        config: { chunkSize: 1 },
      }),
    },
    {
      ...base,
      name: "empty-text",
      title: "TEXT with empty text -> 422",
      body: json({ payload: { type: "TEXT", text: "" } }),
    },
    {
      ...base,
      name: "batch-bad-url",
      title: "nested path payload.items[0].fileUrl -> 422",
      body: json({
        payload: {
          type: "BATCH",
          items: [{ type: "FILE", fileUrl: "not a url" }],
        },
      }),
    },
    {
      ...base,
      name: "text-plain-content-type",
      title: "JSON sent as text/plain is parsed",
      headers: { "content-type": "text/plain" },
      body: json(textJob),
    },
    {
      ...base,
      name: "multipart-content-type",
      title: "JSON sent with a multipart content-type is parsed",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: json(textJob),
    },
    {
      ...base,
      name: "no-content-type",
      title: "no content-type header",
      headers: {},
      body: json(textJob),
    },
    ...malformedBodyCases(base),
    // which check answers first (R:PA §8#10)
    {
      ...base,
      name: "no-auth-malformed",
      title: "no auth + malformed JSON -> 401",
      auth: null,
      body: "{oops",
    },
    {
      ...base,
      name: "not-bearer-malformed",
      title: "non-Bearer header + malformed JSON -> 400 header",
      auth: { header: "Token x" },
      body: "{oops",
    },
    {
      ...base,
      name: "other-region-malformed",
      title: "other region's key + malformed JSON -> 401 region",
      auth: "otherRegion",
      body: "{oops",
    },
    {
      ...base,
      name: "unknown-key-malformed",
      title: "unknown key + malformed JSON -> 401",
      auth: "unknownKey",
      body: "{oops",
    },
    {
      ...base,
      name: "rate-limited-malformed",
      title: "rate limited + malformed JSON -> 429",
      path: "/v1/namespace/nslimited/ingest-jobs",
      auth: "limited",
      body: "{oops",
    },
    {
      ...base,
      name: "invalid-tenant-malformed",
      title: "invalid tenant + malformed JSON -> 400 tenant",
      headers: { ...JSON_HEADERS, "x-tenant-id": "!!" },
      body: "{oops",
    },
    {
      ...base,
      name: "other-org-malformed",
      title: "another org's namespace + malformed JSON -> 401",
      path: "/v1/namespace/nsother/ingest-jobs",
      body: "{oops",
    },
    {
      ...base,
      name: "other-org-invalid-body",
      title: "another org's namespace + invalid body -> 401",
      path: "/v1/namespace/nsother/ingest-jobs",
      body: "{}",
    },
    ...namespaceAccessCases("POST", "/ingest-jobs", json(textJob)).filter(
      (c) => c.name !== "other-org-namespace",
    ),
  ],
};
