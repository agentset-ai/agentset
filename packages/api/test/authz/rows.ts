/**
 * One G-authz row per procedure of the app router (src/router): who may
 * call it and with which input. authz.test.ts fails for a procedure
 * without a row, a row without a procedure, and a row whose minRole or
 * scope differs from the procedure's.
 *
 * P1–P8 (L2-06), P9–P25 (L2-07).
 */
import { s3Fake } from "@agentset/test-utils/fakes";

import type { Rows } from "./matrix";
import type { Seeder } from "./world";
import { VECTOR_STORE_KEY, WORLD } from "./world";

const namespaceInput = ({ namespaceId }: { namespaceId: string }) => ({
  namespaceId,
});

/** The world's CRAWL job: outputs carrying it must mask the header (S-8). */
const jobInput = (ids: { namespaceId: string }) => ({
  ...namespaceInput(ids),
  jobId: `job_${WORLD.crawlJob}`,
});

const DOCUMENT = "authzdoc";
/** S3_BUCKET of the harness env. */
const DOCUMENT_BUCKET = "agentset-test";

const documentInput = (ids: { namespaceId: string }) => ({
  ...namespaceInput(ids),
  documentId: `doc_${DOCUMENT}`,
});

/** A COMPLETED managed-file document of the world's namespace, with its chunks file. */
const seedDocument = async (seed: Seeder) => {
  await seed.document({
    id: DOCUMENT,
    namespaceId: WORLD.namespace,
    ingestJobId: WORLD.crawlJob,
    name: "authz.pdf",
    source: {
      type: "MANAGED_FILE",
      key: `namespaces/${WORLD.namespace}/authz.pdf`,
    },
  });
  s3Fake.put(
    DOCUMENT_BUCKET,
    `namespaces/${WORLD.namespace}/documents/${DOCUMENT}/chunks.json`,
    "[]",
    "application/json",
  );
};

const seedHosting = (seed: Seeder) =>
  seed.hosting({ namespaceId: WORLD.namespace, title: "Authz hosting" });

const UPLOAD = {
  fileName: "authz.md",
  contentType: "text/markdown",
  fileSize: 16,
};

export const rows: Rows = {
  // P1
  "public.namespaces.list": { scope: "organization", minRole: "member" },
  // P2: a BYO store both regions accept; EU stores it, so its key must come
  // back masked (S-4)
  "public.namespaces.create": {
    scope: "organization",
    minRole: "admin",
    input: () => ({
      name: "Authz created",
      slug: "authz-created",
      vectorStoreConfig: {
        provider: "TURBOPUFFER",
        apiKey: VECTOR_STORE_KEY,
        region: "aws-eu-central-1",
      },
    }),
  },
  // P3
  "public.namespaces.get": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
  },
  // P4
  "public.namespaces.update": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), name: "Authz renamed" }),
  },
  // P5 (hidden PUT alias, B-9)
  "public.namespaces.updatePut": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), name: "Authz renamed" }),
  },
  // P6
  "public.namespaces.delete": {
    scope: "namespace",
    minRole: "admin",
    input: namespaceInput,
  },
  // P7
  "public.namespaces.warmUp": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
  },
  // P8
  "public.search.execute": {
    scope: "namespace",
    minRole: "member",
    input: (ids) => ({
      ...namespaceInput(ids),
      query: "authz search",
      rerank: false,
    }),
  },
  // P9: lists the CRAWL job
  "public.ingestJobs.list": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
  },
  // P10
  "public.ingestJobs.create": {
    scope: "namespace",
    minRole: "member",
    input: (ids) => ({
      ...namespaceInput(ids),
      payload: { type: "TEXT", text: "Authz ingest" },
    }),
  },
  // P11
  "public.ingestJobs.get": {
    scope: "namespace",
    minRole: "member",
    input: jobInput,
  },
  // P12
  "public.ingestJobs.delete": {
    scope: "namespace",
    minRole: "member",
    input: jobInput,
  },
  // P13
  "public.ingestJobs.reIngest": {
    scope: "namespace",
    minRole: "member",
    input: jobInput,
  },
  // P14
  "public.documents.list": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
    seed: seedDocument,
  },
  // P15
  "public.documents.get": {
    scope: "namespace",
    minRole: "member",
    input: documentInput,
    seed: seedDocument,
  },
  // P16
  "public.documents.delete": {
    scope: "namespace",
    minRole: "member",
    input: documentInput,
    seed: seedDocument,
  },
  // P17
  "public.documents.getChunksDownloadUrl": {
    scope: "namespace",
    minRole: "member",
    input: documentInput,
    seed: seedDocument,
  },
  // P18
  "public.documents.getFileDownloadUrl": {
    scope: "namespace",
    minRole: "member",
    input: documentInput,
    seed: seedDocument,
  },
  // P19
  "public.uploads.create": {
    scope: "namespace",
    minRole: "member",
    input: (ids) => ({ ...namespaceInput(ids), ...UPLOAD }),
  },
  // P20
  "public.uploads.createBatch": {
    scope: "namespace",
    minRole: "member",
    input: (ids) => ({ ...namespaceInput(ids), files: [UPLOAD] }),
  },
  // P21
  "public.hosting.get": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
    seed: seedHosting,
  },
  // P22
  "public.hosting.enable": {
    scope: "namespace",
    minRole: "admin",
    input: namespaceInput,
  },
  // P23
  "public.hosting.update": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), title: "Authz retitled" }),
    seed: seedHosting,
  },
  // P24 (hidden PUT alias, B-9)
  "public.hosting.updatePut": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), title: "Authz retitled" }),
    seed: seedHosting,
  },
  // P25
  "public.hosting.delete": {
    scope: "namespace",
    minRole: "admin",
    input: namespaceInput,
    seed: seedHosting,
  },
};
