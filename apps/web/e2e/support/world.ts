/**
 * Seed data for e2e: the base world written once per server start (by
 * scripts/serve.ts) and factories for tests that need their own rows.
 * Everything is synthetic. Ids are lowercase alphanumerics (the public API
 * adds its `ns_`/`job_`/`doc_` prefixes).
 */
import { randomBytes } from "node:crypto";
import pg from "pg";

import { databaseUrl } from "@agentset/test-utils/pg";
import { insertRow } from "@agentset/test-utils/seed";

import { API_KEY_PREFIX, HOSTS } from "./config";
import { assertE2EEnvironment, e2eDatabase, harness, region } from "./env";

let pool: pg.Pool | undefined;

/** Pool on the e2e database (privileged: e2e runs only). */
export const getPool = () => {
  assertE2EEnvironment("the e2e database pool");
  pool ??= new pg.Pool({
    connectionString: databaseUrl(harness, e2eDatabase),
    max: 4,
  });
  return pool;
};

export const closePool = async () => {
  const current = pool;
  pool = undefined;
  await current?.end();
};

/** Short unique suffix for per-test rows (parallel workers, retries). */
export const uid = () => randomBytes(5).toString("hex");

const now = () => new Date();

/** Namespace configs valid for the region (EU has no managed vector store). */
export const regionNamespaceConfig = () =>
  region === "eu"
    ? {
        embeddingConfig: {
          provider: "MANAGED_OPENAI",
          model: "text-embedding-3-large",
        },
        vectorStoreConfig: {
          provider: "TURBOPUFFER",
          apiKey: "tpuf-e2e-key",
          region: "aws-eu-central-1",
        },
      }
    : {
        embeddingConfig: {
          provider: "MANAGED_OPENAI",
          model: "text-embedding-3-large",
        },
        vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
      };

/** Turbopuffer namespace name the engine uses for a namespace id. */
export const vectorNamespaceName = (namespaceId: string) => `as_${namespaceId}`;

export const createUser = (
  client: pg.Pool,
  user: { id: string; email: string; name?: string },
) =>
  insertRow(client, "user", {
    name: user.email.split("@")[0],
    emailVerified: true,
    createdAt: now(),
    updatedAt: now(),
    ...user,
  });

export const createOrganization = (
  client: pg.Pool,
  org: {
    id: string;
    slug: string;
    name?: string;
    plan?: string;
    stripeId?: string;
    searchLimit?: number;
    pagesLimit?: number;
    apiRatelimit?: number;
  },
) =>
  insertRow(client, "organization", {
    name: org.slug,
    plan: "pro",
    searchLimit: 1_000_000,
    pagesLimit: 1_000_000,
    apiRatelimit: 1000,
    createdAt: now(),
    ...org,
  });

export const addMember = (
  client: pg.Pool,
  member: { organizationId: string; userId: string; role?: string },
) =>
  insertRow(client, "member", {
    id: `mem${member.organizationId}${member.userId}`.slice(0, 60),
    role: "owner",
    createdAt: now(),
    ...member,
  });

export const createInvitation = (
  client: pg.Pool,
  invitation: {
    id: string;
    organizationId: string;
    email: string;
    inviterId: string;
    role?: string;
  },
) =>
  insertRow(client, "invitation", {
    role: "member",
    status: "pending",
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    createdAt: now(),
    ...invitation,
  });

export const createApiKey = async (
  client: pg.Pool,
  key: { organizationId: string; key?: string; label?: string },
) => {
  const value = key.key ?? `${API_KEY_PREFIX}e2e${uid()}${uid()}`;
  await insertRow(client, "OrganizationApiKey", {
    id: `key${uid()}`,
    label: key.label ?? "E2E key",
    scope: "all",
    createdAt: now(),
    updatedAt: now(),
    organizationId: key.organizationId,
    key: value,
  });
  return value;
};

export const createNamespace = (
  client: pg.Pool,
  namespace: {
    id: string;
    organizationId: string;
    slug: string;
    name?: string;
    status?: string;
    embeddingConfig?: Record<string, unknown>;
    vectorStoreConfig?: Record<string, unknown>;
  },
) =>
  insertRow(
    client,
    "namespace",
    {
      name: namespace.slug,
      ...regionNamespaceConfig(),
      createdAt: now(),
      updatedAt: now(),
      ...namespace,
    },
    ["embeddingConfig", "vectorStoreConfig"],
  );

export const createHosting = async (
  client: pg.Pool,
  hosting: {
    id: string;
    namespaceId: string;
    slug: string;
    title?: string;
    logo?: string;
    protected?: boolean;
    allowedEmails?: string[];
    allowedEmailDomains?: string[];
    domain?: string;
  },
) => {
  const { domain, ...row } = hosting;
  await insertRow(client, "Hosting", {
    title: hosting.slug,
    protected: false,
    allowedEmails: [],
    allowedEmailDomains: [],
    exampleQuestions: [],
    exampleSearchQueries: [],
    createdAt: now(),
    updatedAt: now(),
    ...row,
  });
  if (domain) {
    await insertRow(client, "Domain", {
      id: `dom${hosting.id}`,
      slug: domain,
      verified: true,
      hostingId: hosting.id,
      createdAt: now(),
      updatedAt: now(),
    });
  }
};

export const createIngestJob = (
  client: pg.Pool,
  job: {
    id: string;
    namespaceId: string;
    status?: string;
    name?: string;
    text?: string;
  },
) =>
  insertRow(
    client,
    "ingest_job",
    {
      id: job.id,
      namespaceId: job.namespaceId,
      name: job.name ?? null,
      status: job.status ?? "COMPLETED",
      payload: { type: "TEXT", text: job.text ?? "Seed text", fileName: null },
      queuedAt: now(),
      completedAt: job.status === "COMPLETED" || !job.status ? now() : null,
      createdAt: now(),
      updatedAt: now(),
    },
    ["payload", "config"],
  );

export const createDocument = (
  client: pg.Pool,
  doc: {
    id: string;
    ingestJobId: string;
    namespaceId: string;
    name?: string;
    status?: string;
    text?: string;
    source?: Record<string, unknown>;
    documentProperties?: Record<string, unknown>;
  },
) =>
  insertRow(
    client,
    "document",
    {
      id: doc.id,
      ingestJobId: doc.ingestJobId,
      namespaceId: doc.namespaceId,
      name: doc.name ?? "Seed document",
      status: doc.status ?? "COMPLETED",
      source: doc.source ?? {
        type: "TEXT",
        text: doc.text ?? "Seed document text",
      },
      documentProperties: doc.documentProperties,
      totalChunks: 1,
      totalTokens: 10,
      totalCharacters: (doc.text ?? "Seed document text").length,
      totalPages: 1,
      queuedAt: now(),
      completedAt: now(),
      createdAt: now(),
      updatedAt: now(),
    },
    ["source", "config", "documentProperties"],
  );

export const createWebhook = (
  client: pg.Pool,
  webhook: {
    id: string;
    organizationId: string;
    secret: string;
    name?: string;
    url?: string;
    triggers?: string[];
  },
) =>
  insertRow(
    client,
    "Webhook",
    {
      name: "Seed hook",
      url: `https://hooks.e2e.test/${webhook.id}`,
      triggers: ["document.ready"],
      createdAt: now(),
      updatedAt: now(),
      ...webhook,
    },
    ["triggers"],
  );

/** One org with an owner, an API key and an active namespace. */
export const createTenant = async (
  client: pg.Pool,
  { prefix, plan = "pro" }: { prefix: string; plan?: string },
) => {
  const id = `${prefix}${uid()}`;
  const user = { id: `u${id}`, email: `${id}@e2e.test` };
  await createUser(client, user);
  await createOrganization(client, { id: `o${id}`, slug: `org-${id}`, plan });
  await addMember(client, { organizationId: `o${id}`, userId: user.id });
  const apiKey = await createApiKey(client, { organizationId: `o${id}` });
  await createNamespace(client, {
    id: `n${id}`,
    organizationId: `o${id}`,
    slug: `ns-${id}`,
    name: `Namespace ${id}`,
  });
  return {
    id,
    user,
    organizationId: `o${id}`,
    organizationSlug: `org-${id}`,
    apiKey,
    namespaceId: `n${id}`,
    namespaceSlug: `ns-${id}`,
  };
};

export type Tenant = Awaited<ReturnType<typeof createTenant>>;

// ---------- base world ----------

export const WORLD = {
  owner: { id: "e2eowner", email: "owner@e2e.test", name: "E2E Owner" },
  /** allowed on the protected hosting by email domain, member of no org */
  alice: { id: "e2ealice", email: "alice@allowed.e2e.test", name: "Alice" },
  /** member of no org, not allowed anywhere */
  bob: { id: "e2ebob", email: "bob@e2e.test", name: "Bob" },
  org: { id: "e2eorg", slug: "e2e-org", name: "E2E Org" },
  apiKey: `${API_KEY_PREFIX}e2eworldkeyowner`,
  docs: { id: "e2ensdocs", slug: "docs", name: "Docs" },
  secret: { id: "e2enssecret", slug: "secret", name: "Secret" },
  plain: { id: "e2ensplain", slug: "plain", name: "Plain" },
  hosting: {
    public: {
      id: "e2ehostpublic",
      slug: "e2e-docs",
      domain: HOSTS.publicDomain,
    },
    protected: {
      id: "e2ehostsecret",
      slug: "e2e-secret",
      domain: HOSTS.protectedDomain,
      allowedEmailDomains: ["allowed.e2e.test"],
    },
    plain: { id: "e2ehostplain", slug: "e2e-plain", domain: HOSTS.plainDomain },
  },
  job: { id: "e2ejobdocs" },
  document: { id: "e2edocdocs", name: "Getting started.md" },
} as const;

export const seedWorld = async (client: pg.Pool) => {
  await createUser(client, WORLD.owner);
  await createUser(client, WORLD.alice);
  await createUser(client, WORLD.bob);
  await createOrganization(client, { ...WORLD.org, plan: "pro" });
  await addMember(client, {
    organizationId: WORLD.org.id,
    userId: WORLD.owner.id,
  });
  await createApiKey(client, {
    organizationId: WORLD.org.id,
    key: WORLD.apiKey,
    label: "World key",
  });
  for (const ns of [WORLD.docs, WORLD.secret, WORLD.plain]) {
    await createNamespace(client, { ...ns, organizationId: WORLD.org.id });
  }
  await createHosting(client, {
    ...WORLD.hosting.public,
    namespaceId: WORLD.docs.id,
    title: "E2E Docs",
  });
  await createHosting(client, {
    ...WORLD.hosting.protected,
    allowedEmailDomains: [...WORLD.hosting.protected.allowedEmailDomains],
    namespaceId: WORLD.secret.id,
    title: "E2E Secret",
    protected: true,
  });
  await createHosting(client, {
    ...WORLD.hosting.plain,
    namespaceId: WORLD.plain.id,
    title: "E2E Plain",
  });
  await createIngestJob(client, {
    id: WORLD.job.id,
    namespaceId: WORLD.docs.id,
    name: "Seed job",
  });
  await createDocument(client, {
    id: WORLD.document.id,
    ingestJobId: WORLD.job.id,
    namespaceId: WORLD.docs.id,
    name: WORLD.document.name,
  });
  await client.query(
    `UPDATE namespace SET "totalIngestJobs" = 1, "totalDocuments" = 1, "totalPages" = 1 WHERE id = $1`,
    [WORLD.docs.id],
  );
};
