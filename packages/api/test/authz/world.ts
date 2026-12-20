/**
 * The world every authz call runs against (real Postgres and Redis): two
 * organizations, a user per role plus an outsider, an ACTIVE, a DELETING
 * and another organization's namespace, and the secrets no output may leak.
 * Synthetic data only.
 */
import type { MemberRole } from "@agentset/api-contract";
import type { Region } from "@agentset/test-utils/region";
import {
  createSeeder,
  flushWorkerRedis,
  truncateAll,
} from "@agentset/test-utils";
import { resetFakes, vercelFunctionsFake } from "@agentset/test-utils/fakes";

/**
 * BYO provider credentials: sessions see them masked (S-4). EU offers no
 * BYO embeddings, so there only the vector store key is seeded.
 */
export const PROVIDER_KEY = "sk-authz-provider-key-0001";
export const VECTOR_STORE_KEY = "tpuf-authz-store-key-0002";
/** A CRAWL request header value: admins only (S-8). */
export const CRAWL_SECRET = "Bearer authz-crawl-header-0003";
/** Never in a list; admins only elsewhere (RT-S3). */
export const WEBHOOK_SECRET = "whsec_authz_secret_0004";
/**
 * The organization's "Default API Key" (rows that need it seed it): admins
 * only (S-6). Like `WORLD.apiKey`, never in a key list.
 */
export const DEFAULT_API_KEY = "agentset_authzdefault0005";

export const WORLD = {
  org: "authzorg",
  otherOrg: "authzother",
  namespace: "authzns",
  deleting: "authzdel",
  otherNamespace: "authzotherns",
  crawlJob: "authzcrawl",
  webhook: "authzhook",
  apiKey: "agentset_authzkey0001",
} as const;

export const USERS = {
  owner: "authzowner",
  admin: "authzadmin",
  member: "authzmember",
  /** Owner of the other organization only. */
  outsider: "authzoutsider",
} as const;

export type UserAlias = keyof typeof USERS;

const ROLES: Record<Exclude<UserAlias, "outsider">, MemberRole> = {
  owner: "owner",
  admin: "admin",
  member: "member",
};

const EMBEDDING_CONFIG: Record<Region, Record<string, string>> = {
  us: {
    provider: "OPENAI",
    model: "text-embedding-3-large",
    apiKey: PROVIDER_KEY,
  },
  eu: { provider: "MANAGED_OPENAI", model: "text-embedding-3-large" },
};

const namespace = (
  region: Region,
  id: string,
  organizationId: string,
  status = "ACTIVE",
) => ({
  id,
  organizationId,
  status,
  slug: id,
  embeddingConfig: EMBEDDING_CONFIG[region],
  vectorStoreConfig: {
    provider: "TURBOPUFFER",
    apiKey: VECTOR_STORE_KEY,
    region: "aws-eu-central-1",
  },
});

export type Seeder = ReturnType<typeof createSeeder>;

/** Empty database, Redis and fakes, then the region's world. */
export const seedWorld = async (region: Region = "us") => {
  await vercelFunctionsFake.drain();
  await truncateAll();
  await flushWorkerRedis();
  resetFakes();

  const seed = createSeeder();
  for (const id of [WORLD.org, WORLD.otherOrg]) {
    await seed.organization({ id, slug: id, plan: "pro" });
  }
  for (const [alias, id] of Object.entries(USERS)) {
    await seed.user({ id, email: `${alias}@authz.example.test` });
  }
  for (const [alias, role] of Object.entries(ROLES)) {
    await seed.member({
      organizationId: WORLD.org,
      userId: USERS[alias as keyof typeof ROLES],
      role,
    });
  }
  await seed.member({
    organizationId: WORLD.otherOrg,
    userId: USERS.outsider,
    role: "owner",
  });

  await seed.namespace(namespace(region, WORLD.namespace, WORLD.org));
  await seed.namespace(
    namespace(region, WORLD.deleting, WORLD.org, "DELETING"),
  );
  await seed.namespace(namespace(region, WORLD.otherNamespace, WORLD.otherOrg));
  await seed.ingestJob({
    id: WORLD.crawlJob,
    namespaceId: WORLD.namespace,
    payload: {
      type: "CRAWL",
      url: "https://docs.example.test",
      headers: { Authorization: CRAWL_SECRET },
    },
  });
  await seed.webhook({
    id: WORLD.webhook,
    organizationId: WORLD.org,
    secret: WEBHOOK_SECRET,
  });
  await seed.organizationApiKey({
    organizationId: WORLD.org,
    key: WORLD.apiKey,
  });
  return seed;
};
