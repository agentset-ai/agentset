/**
 * Shared by the SDK compat suites (ts.spec.ts, py.spec.ts):
 * - `expectedFailures`: cases that fail against today's API (shrink-only);
 * - `sdkFetch`: the fetcher handed to the TS SDK (Vercel bypass header,
 *   presigned uploads to the fake bucket);
 * - `sdkWorld()`: one fresh org with every resource the cases touch.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";

import { fakes } from "../fakes/client";
import { FAKES_URL, region, S3 } from "../support/config";
import { vercelBypassSecret, webRoot } from "../support/env";
import {
  createDocument,
  createHosting,
  createIngestJob,
  createNamespace,
  createTenant,
  uid,
  vectorNamespaceName,
} from "../support/world";

export type Sdk = "ts" | "py" | "py-0.8.0";

export const EXPECTED_FAILURES_FILE = join(
  webRoot,
  "e2e/sdk/expected-failures.json",
);

export const expectedFailures = (sdk: Sdk): Record<string, string> =>
  (
    JSON.parse(readFileSync(EXPECTED_FAILURES_FILE, "utf8")) as Record<
      Sdk,
      Record<string, string>
    >
  )[sdk];

/** Sent on every SDK request when the target is a protected Vercel deploy. */
export const bypassHeaders = (): Record<string, string> =>
  vercelBypassSecret
    ? { "x-vercel-protection-bypass": vercelBypassSecret }
    : {};

export const sdkFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const headers = new Headers(init?.headers);
  if (S3.urlPattern.test(url.href)) {
    // presigned PUT from `uploads.upload()`: the runner has no fake DNS
    headers.set("x-e2e-host", url.host);
    return fetch(`${FAKES_URL}${url.pathname}${url.search}`, {
      ...init,
      headers,
    });
  }
  for (const [name, value] of Object.entries(bypassHeaders())) {
    headers.set(name, value);
  }
  return fetch(input, { ...init, headers });
};

export const SEARCH_ROWS = [
  { text: "Getting started with Agentset namespaces" },
  { text: "Uploading files and ingest jobs" },
  { text: "Hosting a chat page on a custom domain" },
];

const apiId = (prefix: string, id: string) => `${prefix}_${id}`;

/** The stored properties of the managed file document (`documents.file`). */
export const FILE_PROPERTIES = { fileSize: 12, mimeType: "application/pdf" };

/** Provider keys of the `byo` namespace (test placeholders). */
const BYO_KEYS = {
  embedding: "sk-e2e-byo-embedding-1234",
  vectorStore: "tpuf-e2e-byo-store-5678",
};

/**
 * A fresh org, API key and namespaces with jobs, documents, hostings,
 * vectors and stored files. Every case gets its own resource where the
 * legacy API would otherwise leak state between cases (B-4 namespace cache,
 * deletes).
 */
export const sdkWorld = async (pool: pg.Pool) => {
  const tenant = await createTenant(pool, { prefix: "sdk" });
  const main = tenant.namespaceId;
  const namespace = async (role: string) => {
    const id = `n${role}${uid()}`;
    await createNamespace(pool, {
      id,
      organizationId: tenant.organizationId,
      slug: `${role}-${id}`.toLowerCase(),
      name: `SDK ${role}`,
    });
    return id;
  };
  const [get, update, remove, hosted, hostingRemove] = await Promise.all(
    ["get", "update", "delete", "hosted", "unhost"].map(namespace),
  );
  // display-form configs (decision S-4); EU offers no BYO embeddings
  const byo = `nbyo${uid()}`;
  await createNamespace(pool, {
    id: byo,
    organizationId: tenant.organizationId,
    slug: `byo-${byo}`.toLowerCase(),
    name: "SDK byo",
    vectorStoreConfig: {
      provider: "TURBOPUFFER",
      apiKey: BYO_KEYS.vectorStore,
      region: "aws-eu-central-1",
    },
    ...(region === "us" && {
      embeddingConfig: {
        provider: "OPENAI",
        model: "text-embedding-3-large",
        apiKey: BYO_KEYS.embedding,
      },
    }),
  });
  for (const [nsId, slug] of [
    [hosted!, `h${uid()}`],
    [hostingRemove!, `h${uid()}`],
  ] as const) {
    await createHosting(pool, { id: `host${uid()}`, namespaceId: nsId, slug });
  }

  const job = async (status = "COMPLETED") => {
    const id = `j${uid()}`;
    await createIngestJob(pool, {
      id,
      namespaceId: main,
      status,
      name: `Job ${status}`,
    });
    return id;
  };
  const [jobDone, jobRemove, jobFailed] = await Promise.all([
    job(),
    job(),
    job("FAILED"),
  ]);
  const fileKey = `namespaces/${main}/files/${uid()}-guide.pdf`;
  const doc = async (
    extra: Pick<
      Parameters<typeof createDocument>[1],
      "source" | "documentProperties"
    > = {},
  ) => {
    const id = `d${uid()}`;
    await createDocument(pool, {
      id,
      ingestJobId: jobDone,
      namespaceId: main,
      ...extra,
    });
    return id;
  };
  const [docDone, docFile, docRemove] = await Promise.all([
    doc(),
    doc({
      source: { type: "MANAGED_FILE", key: fileKey, fileName: "guide.pdf" },
      documentProperties: FILE_PROPERTIES,
    }),
    doc(),
  ]);

  await fakes.putObject(
    `namespaces/${main}/documents/${docDone}/chunks.json`,
    JSON.stringify([{ id: "c1", text: "chunk" }]),
  );
  await fakes.putObject(fileKey, "%PDF-1.4 e2e", "application/pdf");
  await fakes.seedVectors(
    vectorNamespaceName(main),
    SEARCH_ROWS.map((row, i) => ({ id: `${docDone}#${i}`, ...row })),
  );

  return {
    region,
    apiKey: tenant.apiKey,
    organizationId: apiId("org", tenant.organizationId),
    namespaces: {
      main: apiId("ns", main),
      get: apiId("ns", get!),
      update: apiId("ns", update!),
      delete: apiId("ns", remove!),
      hosted: apiId("ns", hosted!),
      hostingDelete: apiId("ns", hostingRemove!),
      byo: apiId("ns", byo),
    },
    jobs: {
      done: apiId("job", jobDone),
      delete: apiId("job", jobRemove),
      failed: apiId("job", jobFailed),
    },
    documents: {
      done: apiId("doc", docDone),
      file: apiId("doc", docFile),
      delete: apiId("doc", docRemove),
    },
    fileProperties: FILE_PROPERTIES,
    searchQuery: "getting started",
    keywordQuery: "hosting",
  };
};

export type SdkWorld = Awaited<ReturnType<typeof sdkWorld>>;

/** Body for creating a namespace through an SDK (EU needs its own store). */
export const newNamespaceBody = (slug: string) => ({
  name: `SDK created ${slug}`,
  slug,
  ...(region === "eu"
    ? {
        vectorStoreConfig: {
          provider: "TURBOPUFFER" as const,
          apiKey: "tpuf-e2e-key",
          region: "aws-eu-central-1" as const,
        },
      }
    : {}),
});
