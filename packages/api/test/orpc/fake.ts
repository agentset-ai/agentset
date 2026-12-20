/**
 * Deterministic in-memory backend for the oRPC boundary tests (ported from
 * the compatibility spike): API keys, a rate limiter, organizations,
 * members, namespaces, documents and ingest jobs. Synthetic data only.
 */
import type { MemberRole } from "@agentset/api-contract";
import type { Hosting, IngestJob, Namespace } from "@agentset/db/types";
import { ProviderUnavailableError } from "@agentset/engine/errors";

export interface FakeOrg {
  id: string;
  name: string;
  plan: string;
  apiRatelimit: number;
  searchLimit: number;
  searchUsage: number;
  totalPages: number;
  pagesLimit: number;
}

const org = (
  id: string,
  over: Partial<FakeOrg> & Pick<FakeOrg, "name" | "plan">,
): FakeOrg => ({
  id,
  apiRatelimit: 600,
  searchLimit: 1000,
  searchUsage: 0,
  totalPages: 10,
  pagesLimit: 100000,
  ...over,
});

export const ORGS = {
  cpro1: org("cpro1", { name: "Pro Org", plan: "pro" }),
  cfree1: org("cfree1", {
    name: "Free Org",
    plan: "free",
    apiRatelimit: 60,
    totalPages: 1000,
    pagesLimit: 1000,
    searchUsage: 1000,
  }),
  clim1: org("clim1", { name: "Limited Org", plan: "pro", apiRatelimit: 0 }),
  cother: org("cother", { name: "Other Org", plan: "pro" }),
} satisfies Record<string, FakeOrg>;

type OrgId = keyof typeof ORGS;

export const API_KEYS: Record<string, OrgId> = {
  agentset_prokey: "cpro1",
  agentset_freefull: "cfree1",
  agentset_limited: "clim1",
  agentset_eu_prokey: "cpro1",
};

export const USERS = {
  owner: { id: "uowner", email: "owner@example.test" },
  admin: { id: "uadmin", email: "admin@example.test" },
  member: { id: "umember", email: "member@example.test" },
  outsider: { id: "uoutsider", email: "outsider@example.test" },
} as const;

export type UserAlias = keyof typeof USERS;

const MEMBERS: { organizationId: OrgId; userId: string; role: string }[] = [
  { organizationId: "cpro1", userId: "uowner", role: "owner" },
  { organizationId: "cpro1", userId: "uadmin", role: "admin" },
  { organizationId: "cpro1", userId: "umember", role: "member" },
  { organizationId: "cother", userId: "uoutsider", role: "owner" },
];

/** A provider key long enough to keep a visible suffix when masked. */
export const PROVIDER_KEY = "sk-test-provider-key-0001";
/** A CRAWL request header value: shown to API keys and admins only. */
export const CRAWL_SECRET = "Bearer test-crawl-header-0001";

const date = (iso: string) => new Date(iso);

const namespace = (
  id: string,
  organizationId: string,
  over: Partial<Namespace> = {},
): Namespace =>
  ({
    id,
    name: `Namespace ${id}`,
    slug: `namespace-${id}`,
    organizationId,
    status: "ACTIVE",
    createdAt: date("2025-01-01T10:00:00.000Z"),
    updatedAt: date("2025-01-01T10:00:00.000Z"),
    embeddingConfig: {
      provider: "OPENAI",
      model: "text-embedding-3-large",
      apiKey: PROVIDER_KEY,
    },
    vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
    fileStoreConfig: null,
    ...over,
  }) as Namespace;

export interface FakeDocument {
  id: string;
  namespaceId: string;
  ingestJobId: string;
  tenantId: string | null;
  status: "COMPLETED" | "FAILED";
  name: string;
  source: { type: "TEXT"; text: string };
  totalChunks: number;
  totalTokens: number;
  totalCharacters: number;
  totalPages: number;
  createdAt: Date;
  completedAt: Date | null;
}

/** d5 (newest, tenant t1) … d1 (oldest); odd ones COMPLETED, even FAILED. */
const documents = () =>
  [1, 2, 3, 4, 5].map((n): FakeDocument => ({
    id: `d${n}`,
    namespaceId: "nsA",
    ingestJobId: "j1",
    tenantId: n === 5 ? "t1" : null,
    status: n % 2 ? "COMPLETED" : "FAILED",
    name: `Document ${n}`,
    source: { type: "TEXT", text: `text ${n}` },
    totalChunks: 1,
    totalTokens: 10,
    totalCharacters: 40,
    totalPages: 1,
    createdAt: date(`2025-02-0${n}T10:00:00.000Z`),
    // milliseconds survive the RPC round trip
    completedAt: n === 1 ? date("2025-02-01T10:05:00.123Z") : null,
  }));

const crawlJob = () =>
  ({
    id: "jcrawl",
    namespaceId: "nsA",
    tenantId: null,
    externalId: null,
    status: "COMPLETED",
    error: null,
    name: "Crawl",
    payload: {
      type: "CRAWL",
      url: "https://docs.example.test",
      headers: { Authorization: CRAWL_SECRET, "X-Short": "abc" },
    },
    config: null,
    createdAt: date("2025-03-01T10:00:00.000Z"),
    queuedAt: null,
    preProcessingAt: null,
    processingAt: null,
    completedAt: null,
    failedAt: null,
  }) as unknown as IngestJob;

/** The hosting of nsA, rerank and LLM configs unset (the output fills them in). */
const hosting = () =>
  ({
    id: "hA",
    namespaceId: "nsA",
    title: "Hosted",
    slug: "hosted",
    rerankConfig: null,
    llmConfig: null,
    createdAt: date("2025-01-02T10:00:00.000Z"),
    updatedAt: date("2025-01-02T10:00:00.000Z"),
  }) as unknown as Hosting;

export const HOSTING_UPDATED_AT = date("2025-04-02T08:00:00.456Z");

const initial = () => ({
  namespaces: [
    namespace("nsA", "cpro1"),
    namespace("nsF", "cfree1"),
    namespace("nsL", "clim1"),
    namespace("nsOther", "cother"),
    namespace("nsDel", "cpro1", { status: "DELETING" }),
  ],
  documents: documents(),
  ingestJobs: [crawlJob()],
  hostings: [hosting()],
  /** Arguments of each PostHog `api_request` event */
  events: [] as unknown[][],
  /** Each key getApiKeyInfo looked up */
  apiKeyLookups: [] as string[],
});

export let state = initial();
export const resetState = () => {
  state = initial();
};

export const FIXED_RESET = 1766145660000;

/** Upstash-like limiter; `clim1` is over its limit. */
export const ratelimit = (limit: number) => ({
  limit: (identifier: string) => {
    const success = identifier !== "clim1";
    return Promise.resolve({
      success,
      limit,
      remaining: success ? Math.max(limit - 1, 0) : 0,
      reset: FIXED_RESET,
      pending: Promise.resolve(),
    });
  },
});

export const getApiKeyInfo = (apiKey: string) => {
  state.apiKeyLookups.push(apiKey);
  const organizationId = API_KEYS[apiKey];
  if (!organizationId) return Promise.resolve(null);
  const { id: _id, ...organization } = ORGS[organizationId];
  return Promise.resolve({ scope: "all", organizationId, organization });
};

export const getCachedNamespace = ({
  namespaceId,
  organizationId,
}: {
  namespaceId: string;
  organizationId: string;
}) =>
  Promise.resolve(
    state.namespaces.find(
      (n) =>
        n.id === namespaceId &&
        n.organizationId === organizationId &&
        n.status === "ACTIVE",
    ) ?? null,
  );

const roleOf = (role: string): MemberRole =>
  role === "owner" || role === "admin" ? role : "member";

export const getMembership = ({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) => {
  const member = MEMBERS.find(
    (m) => m.organizationId === organizationId && m.userId === userId,
  );
  return Promise.resolve(
    member
      ? { organization: ORGS[member.organizationId], role: roleOf(member.role) }
      : null,
  );
};

export const getNamespaceForMember = async ({
  namespaceId,
  userId,
}: {
  namespaceId: string;
  userId: string;
}) => {
  const ns = state.namespaces.find(
    (n) => n.id === namespaceId && n.status === "ACTIVE",
  );
  if (!ns) return null;
  const membership = await getMembership({
    organizationId: ns.organizationId,
    userId,
  });
  return membership ? { namespace: ns, ...membership } : null;
};

/** `cookie: session=<userId>` → that user; anything else: signed out. */
export const sessionFromHeaders = (headers: Headers) => {
  const id = /(?:^|;\s*)session=([^;]+)/.exec(headers.get("cookie") ?? "")?.[1];
  const user = Object.values(USERS).find((u) => u.id === id);
  return Promise.resolve(
    user ? { user: { ...user }, session: { id: `session-${user.id}` } } : null,
  );
};

export const sessionCookie = (user: UserAlias) => ({
  cookie: `session=${USERS[user].id}`,
});

/** The app host of the RPC mount in these tests (M-2). */
export const APP_HOST = "localhost:3000";
export const isAppHost = (host: string) => host === APP_HOST;
export const appBaseUrl = () => `http://${APP_HOST}`;

/** What a browser adds to the dashboard's same-origin fetch. */
export const SAME_ORIGIN = { "sec-fetch-site": "same-origin" } as const;

export const analytics = {
  identifyOrganization: () => undefined,
  logServerEvent: (...args: unknown[]) => {
    state.events.push(args);
  },
  flushServerEvents: () => Promise.resolve(),
};

/** A unique violation as pg reports it (SQLSTATE 23505). */
export class FakeUniqueError extends Error {
  code = "23505";
}

/** Text that makes the fake service throw an unknown error (RT-S9). */
export const UNKNOWN_ERROR_TEXT = "__unknown_error__";
/** In the unknown error's message: must never reach a response or an EU log. */
export const LEAK_MARKER = "leak-marker-7f3a";
/** Text that makes the fake service refuse a provider the region lacks. */
export const UNAVAILABLE_PROVIDER_TEXT = "__unavailable_provider__";
export const UNAVAILABLE_PROVIDER_MESSAGE =
  "This model isn't available in this region";

export const NEW_JOB_CREATED_AT = date("2025-04-01T12:34:56.789Z");

/** Ingest job creation as the service does it (synthetic). */
export const createIngestJob = (
  data: {
    name?: string | null;
    payload: unknown;
    config?: unknown;
    externalId?: string | null;
  },
  { namespaceId, tenantId }: { namespaceId: string; tenantId?: string },
): IngestJob => {
  if (data.externalId === "dup") throw new FakeUniqueError("unique");
  if ((data.payload as { text?: string }).text === UNKNOWN_ERROR_TEXT) {
    throw new Error(`database exploded: ${LEAK_MARKER}`);
  }
  if ((data.payload as { text?: string }).text === UNAVAILABLE_PROVIDER_TEXT) {
    throw new ProviderUnavailableError(UNAVAILABLE_PROVIDER_MESSAGE);
  }
  const job = {
    id: "jnew",
    namespaceId,
    tenantId: tenantId ?? null,
    externalId: data.externalId ?? null,
    status: "QUEUED",
    error: null,
    name: data.name ?? null,
    payload: data.payload,
    config: data.config ?? null,
    createdAt: NEW_JOB_CREATED_AT,
    queuedAt: null,
    preProcessingAt: null,
    processingAt: null,
    completedAt: null,
    failedAt: null,
  } as unknown as IngestJob;
  state.ingestJobs.push(job);
  return job;
};
