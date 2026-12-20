/**
 * The synthetic world every contract case starts from (rebuilt per case):
 * orgs on each plan/limit, namespaces on each vector store, ingest jobs and
 * documents in every relevant status, hosting, a webhook, vector rows and S3
 * objects. Ids are readable and never start with an API prefix (ns_, job_…).
 */
import type { Region } from "@agentset/test-utils/region";
import { createSeeder, seedDate } from "@agentset/test-utils";
import { engineProviders, fetchFake, s3Fake } from "@agentset/test-utils/fakes";

import type { KeyAlias } from "./types";

export const INFINITY = 1_000_000_000;

export const keyFor = (
  region: Region,
  alias: KeyAlias | "otherRegion" | "unknownKey",
) => {
  if (alias === "unknownKey") {
    return region === "eu" ? "agentset_eu_unknownkey" : "agentset_unknownkey";
  }
  if (alias === "otherRegion") {
    return region === "eu"
      ? "agentset_otherregionkey"
      : "agentset_eu_otherregionkey";
  }
  return region === "eu"
    ? `agentset_eu_${alias}worldkey`
    : `agentset_${alias}worldkey`;
};

export const ASSETS_URL = "https://assets.agentset.invalid";
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

export const PINECONE_HOST = "https://world-index.pinecone.agentset.invalid";

/** EU namespaces bring their own store; US ones run on the managed defaults. */
const regionConfigs = (region: Region) =>
  region === "eu"
    ? {
        embeddingConfig: {
          provider: "MANAGED_OPENAI",
          model: "text-embedding-3-large",
        },
        vectorStoreConfig: {
          provider: "TURBOPUFFER",
          apiKey: "tpuf-world-key",
          region: "aws-eu-central-1",
        },
      }
    : { embeddingConfig: null, vectorStoreConfig: null };

const ORGS: {
  alias: KeyAlias;
  id: string;
  name: string;
  plan: string;
  apiRatelimit: number;
  searchLimit: number;
  searchUsage: number;
  totalPages: number;
  pagesLimit: number;
}[] = [
  {
    alias: "pro",
    id: "orgpro",
    name: "Pro Org",
    plan: "pro",
    apiRatelimit: 600,
    searchLimit: INFINITY,
    searchUsage: 42,
    totalPages: 120,
    pagesLimit: 100_000,
  },
  {
    alias: "free",
    id: "orgfree",
    name: "Free Org",
    plan: "free",
    apiRatelimit: 60,
    searchLimit: 1000,
    searchUsage: 3,
    totalPages: 10,
    pagesLimit: 1000,
  },
  {
    alias: "full",
    id: "orgfull",
    name: "Full Org",
    plan: "free",
    apiRatelimit: 60,
    searchLimit: 1000,
    searchUsage: 1000,
    totalPages: 1000,
    pagesLimit: 1000,
  },
  {
    alias: "one",
    id: "orgone",
    name: "One Org",
    plan: "pro",
    apiRatelimit: 600,
    searchLimit: 1,
    searchUsage: 1,
    totalPages: 0,
    pagesLimit: 100_000,
  },
  {
    alias: "limited",
    id: "orglimited",
    name: "Limited Org",
    plan: "pro",
    apiRatelimit: 0,
    searchLimit: INFINITY,
    searchUsage: 0,
    totalPages: 0,
    pagesLimit: 100_000,
  },
  {
    alias: "enterprise",
    id: "orgenterprise",
    name: "Enterprise Org",
    plan: "enterprise",
    apiRatelimit: 600,
    searchLimit: INFINITY,
    searchUsage: 0,
    totalPages: 0,
    pagesLimit: 100_000,
  },
  {
    alias: "other",
    id: "orgother",
    name: "Other Org",
    plan: "pro",
    apiRatelimit: 600,
    searchLimit: INFINITY,
    searchUsage: 0,
    totalPages: 0,
    pagesLimit: 100_000,
  },
];

/** nsdocs ingest jobs, oldest first (createdAt 02:00 + i minutes). */
export const JOBS = [
  "jobdone",
  "jobfile",
  "jobtenant",
  "jobqueued",
  "jobprocessing",
  "jobdeleting",
  "jobfailed",
] as const;

/** nsdocs documents, oldest first (createdAt 04:00 + i minutes). */
export const DOCS = [
  "docdone",
  "docfile",
  "docnochunks",
  "docqueued",
  "docdeleting",
  "doctenant",
  "docfailed",
] as const;

/** docdone's stored `documentProperties`, the only world document with any. */
export const DOCDONE_PROPERTIES = { fileSize: 2048, mimeType: "text/plain" };

export const jobCreatedAt = (id: string) =>
  seedDate(120 + JOBS.indexOf(id as (typeof JOBS)[number]));
export const docCreatedAt = (id: string) =>
  seedDate(240 + DOCS.indexOf(id as (typeof DOCS)[number]));

/** The opaque cursor the API hands out for a world row. */
export const cursorFor = (prefixedId: string) => {
  const raw = prefixedId.replace(/^(job|doc)_/, "");
  const date = raw.startsWith("job") ? jobCreatedAt(raw) : docCreatedAt(raw);
  return Buffer.from(`${prefixedId}:${date.getTime()}`).toString("base64");
};

export const seedWorld = async (region: Region) => {
  const seed = createSeeder();
  const configs = regionConfigs(region);
  let minute = 0;
  const at = () => {
    const date = seedDate(++minute);
    return { createdAt: date, updatedAt: date };
  };

  for (const org of ORGS) {
    const { alias, ...row } = org;
    await seed.organization({
      ...row,
      slug: row.id,
      createdAt: seedDate(0),
      usageLastChecked: seedDate(0),
      webhookEnabled: alias === "pro",
      ...(alias === "pro" && {
        totalNamespaces: 4,
        totalIngestJobs: 7,
        totalDocuments: 7,
      }),
    });
    await seed.organizationApiKey({
      id: `key${alias}`,
      organizationId: row.id,
      key: keyFor(region, alias),
      label: "Default API Key",
      ...at(),
    });
  }

  const namespace = (id: string, organizationId: string, extra = {}) =>
    seed.namespace({
      id,
      organizationId,
      name: id.slice(2, 3).toUpperCase() + id.slice(3),
      slug: id.slice(2),
      ...configs,
      ...at(),
      ...extra,
    });

  await namespace("nsdocs", "orgpro", {
    name: "Docs",
    slug: "docs",
    totalIngestJobs: 7,
    totalDocuments: 7,
    totalPages: 120,
  });
  await namespace("nspinecone", "orgpro", {
    embeddingConfig: {
      provider: "MANAGED_OPENAI",
      model: "text-embedding-3-large",
    },
    vectorStoreConfig: {
      provider: "PINECONE",
      apiKey: "pc-world-key",
      indexHost: PINECONE_HOST,
    },
  });
  await namespace("nsmanaged", "orgpro", {
    embeddingConfig: null,
    vectorStoreConfig: null,
  });
  await namespace("nsdeleting", "orgpro", { status: "DELETING" });
  await namespace("nsfree", "orgfree");
  await namespace("nsfull", "orgfull");
  await namespace("nsone", "orgone");
  await namespace("nslimited", "orglimited");
  await namespace("nsenterprise", "orgenterprise");
  await namespace("nsother", "orgother");

  const job = (id: string, extra: Record<string, unknown>) => {
    const createdAt = jobCreatedAt(id);
    return seed.ingestJob({
      id,
      namespaceId: "nsdocs",
      name: null,
      payload: { type: "TEXT", text: `Text of ${id}` },
      config: null,
      queuedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      ...extra,
    });
  };

  await job("jobdone", {
    status: "COMPLETED",
    name: "Handbook",
    externalId: "ext-handbook",
    payload: {
      type: "TEXT",
      text: "Agentset handbook",
      fileName: "handbook.txt",
    },
    config: { chunkSize: 512, metadata: { team: "docs" } },
    completedAt: seedDate(130),
  });
  await job("jobfile", {
    status: "COMPLETED",
    payload: {
      type: "MANAGED_FILE",
      key: "namespaces/nsdocs/report.pdf",
      fileName: "report.pdf",
    },
    completedAt: seedDate(131),
  });
  await job("jobtenant", { status: "COMPLETED", tenantId: "t1" });
  await job("jobqueued", { status: "QUEUED" });
  await job("jobprocessing", {
    status: "PROCESSING",
    processingAt: seedDate(132),
  });
  await job("jobdeleting", { status: "QUEUED_FOR_DELETE" });
  await job("jobfailed", {
    status: "FAILED",
    error: "Parsing failed",
    failedAt: seedDate(133),
  });
  await seed.ingestJob({
    id: "jobother",
    namespaceId: "nsother",
    status: "COMPLETED",
    payload: { type: "TEXT", text: "Other text" },
    ...at(),
  });

  const doc = (
    id: string,
    ingestJobId: string,
    extra: Record<string, unknown>,
  ) => {
    const createdAt = docCreatedAt(id);
    return seed.document({
      id,
      namespaceId: "nsdocs",
      ingestJobId,
      source: { type: "TEXT", text: `Text of ${id}` },
      queuedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      ...extra,
    });
  };

  await doc("docdone", "jobdone", {
    status: "COMPLETED",
    name: "handbook.txt",
    source: { type: "TEXT", text: "Agentset handbook" },
    documentProperties: DOCDONE_PROPERTIES,
    totalChunks: 3,
    totalTokens: 120,
    totalCharacters: 480,
    totalPages: 1,
    completedAt: seedDate(250),
  });
  await doc("docfile", "jobfile", {
    status: "COMPLETED",
    name: 'Q3 "final" report.pdf',
    source: {
      type: "MANAGED_FILE",
      key: "namespaces/nsdocs/report.pdf",
      fileName: "report.pdf",
    },
    totalPages: 12,
    completedAt: seedDate(251),
  });
  await doc("docnochunks", "jobdone", { status: "COMPLETED" });
  await doc("docqueued", "jobqueued", { status: "QUEUED" });
  await doc("docdeleting", "jobdone", { status: "DELETING" });
  await doc("doctenant", "jobtenant", { status: "COMPLETED", tenantId: "t1" });
  await doc("docfailed", "jobfailed", {
    status: "FAILED",
    error: "Parsing failed",
    failedAt: seedDate(252),
  });
  await seed.document({
    id: "docother",
    namespaceId: "nsother",
    ingestJobId: "jobother",
    status: "COMPLETED",
    source: { type: "TEXT", text: "Other text" },
    ...at(),
  });

  await seed.hosting({
    id: "hostingdocs",
    namespaceId: "nsdocs",
    slug: "docs-hosting",
    title: "Docs",
    logo: `${ASSETS_URL}/namespaces/ns_nsdocs/hosting/logo_world01`,
    ogImage: `${ASSETS_URL}/namespaces/ns_nsdocs/hosting/og_image_world01`,
    exampleQuestions: ["What is Agentset?"],
    welcomeMessage: "Ask me about the docs",
    ...at(),
  });
  await seed.domain({
    id: "domaindocs",
    hostingId: "hostingdocs",
    slug: "docs.example.test",
    verified: true,
    lastChecked: seedDate(0),
    ...at(),
  });
  await seed.hosting({
    id: "hostingfree",
    namespaceId: "nsfree",
    slug: "free-hosting",
    title: "Free",
    ...at(),
  });

  await seed.webhook({
    id: "webhookpro",
    organizationId: "orgpro",
    name: "All events",
    url: "https://hooks.example.test/agentset",
    secret: "whsec_world_placeholder",
    // queued_for_resync: no legacy route handler emitted it, so the goldens
    // recorded before it was added here still hold; RT-C11 (L2-09) emits it
    triggers: [
      "ingest_job.queued",
      "ingest_job.queued_for_deletion",
      "ingest_job.queued_for_resync",
      "document.queued_for_deletion",
    ],
    ...at(),
  });

  // vector rows: namespace as_<id>[_<tenant>] (Turbopuffer), agentset:<id> (Pinecone)
  const rows = [
    {
      id: "chunk-handbook-1",
      text: "Agentset is a platform for retrieval augmented generation",
      documentId: "doc_docdone",
      page: 1,
      category: "intro",
    },
    {
      id: "chunk-handbook-2",
      text: "Namespaces group documents and their vector index",
      documentId: "doc_docdone",
      page: 2,
      category: "concepts",
    },
    {
      id: "chunk-handbook-3",
      text: "Ingest jobs turn files and text into searchable chunks",
      documentId: "doc_docdone",
      page: 3,
      category: "concepts",
    },
    {
      id: "chunk-report-1",
      text: "Quarterly revenue grew while costs stayed flat",
      documentId: "doc_docfile",
      page: 1,
      category: "finance",
    },
  ];
  engineProviders.seedTurbopuffer("as_nsdocs", rows);
  engineProviders.seedTurbopuffer("as_nsdocs_t1", [
    {
      id: "chunk-tenant-1",
      text: "Tenant onboarding notes for agentset",
      documentId: "doc_doctenant",
      page: 1,
      category: "tenant",
    },
  ]);
  for (const ns of ["nsfree", "nsenterprise", "nsother"]) {
    engineProviders.seedTurbopuffer(`as_${ns}`, rows.slice(0, 1));
  }
  engineProviders.seedPinecone(PINECONE_HOST, "agentset:nspinecone", rows);

  // hosting images given as assets URLs are downloaded again
  fetchFake.register({
    host: new URL(ASSETS_URL).host,
    handle: () =>
      new Response(Buffer.from(PNG_1X1, "base64"), {
        headers: { "content-type": "image/png" },
      }),
  });

  const bucket = "agentset-test";
  s3Fake.put(
    bucket,
    "namespaces/nsdocs/documents/docdone/chunks.json",
    JSON.stringify([{ id: "chunk-handbook-1", text: rows[0]!.text }]),
    "application/json",
  );
  for (const file of ["report.pdf", "notes.pdf"]) {
    s3Fake.put(
      bucket,
      `namespaces/nsdocs/${file}`,
      "%PDF-1.4",
      "application/pdf",
    );
  }
};
