/**
 * Seed factories for the 16 application tables, written as plain SQL so they
 * outlive the ORM (Prisma today, Drizzle from L4). Ids and timestamps are
 * deterministic; override anything per call.
 *
 * Timestamps are written as UTC wall-clock strings: the columns are
 * `timestamp without time zone` and pg would otherwise shift JS Dates by the
 * process time zone (the TZ=Africa/Cairo CI leg catches that).
 */
import type pg from "pg";

import { getTestPool } from "./pg";

type Row = Record<string, unknown>;

interface TableSpec {
  table: string;
  json?: readonly string[];
  defaults: (n: number) => Row;
}

/** 2025-01-01T00:00:00.000Z + n minutes */
export const seedDate = (n = 0) =>
  new Date(Date.UTC(2025, 0, 1, 0, 0, 0) + n * 60_000);

const stamps = (n: number) => ({
  createdAt: seedDate(n),
  updatedAt: seedDate(n),
});

const TABLES = {
  organization: {
    table: "organization",
    defaults: (n) => ({
      id: `org${n}`,
      name: `Test Org ${n}`,
      slug: `test-org-${n}`,
      createdAt: seedDate(n),
      usageLastChecked: seedDate(n),
    }),
  },
  user: {
    table: "user",
    defaults: (n) => ({
      id: `user${n}`,
      name: `Test User ${n}`,
      email: `user${n}@example.test`,
      emailVerified: true,
      ...stamps(n),
    }),
  },
  session: {
    table: "session",
    defaults: (n) => ({
      id: `session${n}`,
      token: `test-session-token-${n}`,
      expiresAt: new Date(Date.UTC(2030, 0, 1)),
      ...stamps(n),
    }),
  },
  account: {
    table: "account",
    defaults: (n) => ({
      id: `account${n}`,
      accountId: `account-${n}`,
      providerId: "credential",
      ...stamps(n),
    }),
  },
  verification: {
    table: "verification",
    defaults: (n) => ({
      id: `verification${n}`,
      identifier: `verify-${n}@example.test`,
      value: `test-verification-${n}`,
      expiresAt: new Date(Date.UTC(2030, 0, 1)),
      ...stamps(n),
    }),
  },
  member: {
    table: "member",
    defaults: (n) => ({
      id: `member${n}`,
      role: "owner",
      createdAt: seedDate(n),
    }),
  },
  invitation: {
    table: "invitation",
    defaults: (n) => ({
      id: `invitation${n}`,
      email: `invitee${n}@example.test`,
      role: "member",
      status: "pending",
      expiresAt: new Date(Date.UTC(2030, 0, 1)),
      createdAt: seedDate(n),
    }),
  },
  organizationApiKey: {
    table: "OrganizationApiKey",
    defaults: (n) => ({
      id: `apikey${n}`,
      key: `agentset_testkey${String(n).padStart(8, "0")}`,
      label: `Test key ${n}`,
      scope: "all",
      ...stamps(n),
    }),
  },
  namespace: {
    table: "namespace",
    json: ["embeddingConfig", "vectorStoreConfig", "fileStoreConfig"],
    defaults: (n) => ({
      id: `namespace${n}`,
      name: `Namespace ${n}`,
      slug: `namespace-${n}`,
      ...stamps(n),
    }),
  },
  hosting: {
    table: "Hosting",
    json: ["rerankConfig", "llmConfig"],
    defaults: (n) => ({
      id: `hosting${n}`,
      slug: `hosting-${n}`,
      ...stamps(n),
    }),
  },
  domain: {
    table: "Domain",
    defaults: (n) => ({
      id: `domain${n}`,
      slug: `docs${n}.example.test`,
      lastChecked: seedDate(n),
      ...stamps(n),
    }),
  },
  connection: {
    table: "connection",
    json: ["config"],
    defaults: (n) => ({
      id: `connection${n}`,
      name: `Connection ${n}`,
      type: "NOTION",
      ...stamps(n),
    }),
  },
  ingestJob: {
    table: "ingest_job",
    json: ["payload", "config"],
    defaults: (n) => ({
      id: `ingestjob${n}`,
      status: "COMPLETED",
      payload: { type: "TEXT", text: `Seed text ${n}` },
      queuedAt: seedDate(n),
      ...stamps(n),
    }),
  },
  document: {
    table: "document",
    json: ["source", "config", "documentProperties"],
    defaults: (n) => ({
      id: `document${n}`,
      status: "COMPLETED",
      source: { type: "TEXT", text: `Seed document ${n}` },
      queuedAt: seedDate(n),
      ...stamps(n),
    }),
  },
  webhook: {
    table: "Webhook",
    json: ["triggers"],
    defaults: (n) => ({
      id: `webhook${n}`,
      name: `Webhook ${n}`,
      url: `https://hooks.example.test/${n}`,
      secret: `whsec_test_${n}`,
      triggers: [],
      ...stamps(n),
    }),
  },
  namespaceWebhook: {
    table: "NamespaceWebhook",
    defaults: (n) => ({ id: `nswebhook${n}` }),
  },
} satisfies Record<string, TableSpec>;

export type SeedTable = keyof typeof TABLES;

export const SEED_TABLES = Object.keys(TABLES) as SeedTable[];

const toSqlValue = (value: unknown, isJson: boolean) => {
  if (value === undefined || value === null) return null;
  if (isJson) return JSON.stringify(value);
  if (value instanceof Date)
    return value.toISOString().replace("T", " ").replace("Z", "");
  return value;
};

/** Inserts one row; returns it as written (defaults merged). */
export const insertRow = async (
  client: pg.Pool | pg.PoolClient,
  table: string,
  row: Row,
  json: readonly string[] = [],
) => {
  const columns = Object.keys(row).filter((key) => row[key] !== undefined);
  const values = columns.map((key) => toSqlValue(row[key], json.includes(key)));
  await client.query(
    `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
    values,
  );
  return row;
};

type Seeder = { [K in SeedTable]: (overrides?: Row) => Promise<Row> } & {
  /** Next sequence number used for defaults. */
  sequence: () => number;
};

/**
 * Factories bound to a pg client (defaults to this worker's test database).
 * Every call gets the next sequence number for its default ids/timestamps.
 */
export const createSeeder = (
  client: pg.Pool | pg.PoolClient = getTestPool(),
): Seeder => {
  let n = 0;
  const seeder = { sequence: () => n } as Seeder;
  for (const name of SEED_TABLES) {
    const spec: TableSpec = TABLES[name];
    seeder[name] = (overrides = {}) => {
      n += 1;
      return insertRow(
        client,
        spec.table,
        { ...spec.defaults(n), ...overrides },
        spec.json,
      );
    };
  }
  return seeder;
};

/** Defaults a factory would use, without writing (for expectations). */
export const buildRow = (table: SeedTable, n: number, overrides: Row = {}) => ({
  ...TABLES[table].defaults(n),
  ...overrides,
});
