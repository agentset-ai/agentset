/**
 * Runs one contract case against the API and records what the client saw
 * (status, kept headers, body) plus the side effects: Trigger tasks, webhook
 * events, DB changes, PostHog events, S3 writes, cache invalidations and
 * provider calls. Every case starts from an empty database, Redis and fakes
 * plus the world (world.ts), with seeded randomness.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Region } from "@agentset/test-utils/region";
import { getRedisJson, getTestPool } from "@agentset/test-utils";
import {
  engineProviders,
  fetchFake,
  posthogSink,
  resendSink,
  s3Fake,
  seedMathRandom,
  stripeFake,
  triggerRecorder,
  vercelFunctionsFake,
} from "@agentset/test-utils/fakes";

import type { ApiRequest, Mount } from "./harness";
import type {
  CaseRequest,
  ContractCase,
  Golden,
  KeyAlias,
  Recording,
} from "./types";
import { loadApiApp, resetState } from "./harness";
import { createNormalizer } from "./normalize";
import { keyFor, seedWorld } from "./world";

export const GOLDEN_DIR = fileURLToPath(new URL("./golden", import.meta.url));

export const goldenPath = (region: Region, op: string, name: string) =>
  join(GOLDEN_DIR, region, op, `${name}.json`);

export const readGolden = (region: Region, op: string, name: string) => {
  const path = goldenPath(region, op, name);
  return existsSync(path)
    ? (JSON.parse(readFileSync(path, "utf8")) as Golden)
    : null;
};

export interface ContractTarget {
  region: Region;
  fetch: (request: ApiRequest, mount: Mount) => Promise<Response>;
  dispose: () => Promise<void>;
}

/**
 * What a case is replayed against: the oRPC REST mount (the Start route's
 * handler), with the same request on both mounts.
 */
export const loadTarget = async (region: Region): Promise<ContractTarget> => {
  const app = await loadApiApp(region);
  return { region, fetch: app.fetch, dispose: app.dispose };
};

export const toApiRequest = (
  request: CaseRequest,
  region: Region,
): ApiRequest => {
  const { auth = "pro", headers = {}, ...rest } = request;
  const authorization =
    auth === null
      ? undefined
      : typeof auth === "object"
        ? auth.header.replace(/\{key:(\w+)\}/g, (_, alias: string) =>
            keyFor(region, alias as KeyAlias),
          )
        : `Bearer ${keyFor(region, auth)}`;
  return {
    ...rest,
    headers: {
      ...(authorization !== undefined && { authorization }),
      ...headers,
    },
  };
};

// `connection` was here until L4-12 dropped the table; no golden has a row
// of it
const TABLES = [
  "organization",
  "OrganizationApiKey",
  "user",
  "member",
  "invitation",
  "namespace",
  "ingest_job",
  "document",
  "Hosting",
  "Domain",
  "Webhook",
  "NamespaceWebhook",
  "session",
  "account",
  "verification",
] as const;

/**
 * Database columns a migration dropped after the goldens were recorded
 * (GR7 two-step drops): golden rows still have them, the tables no longer
 * do. Not API output (`sideEffects.db` is the harness's view of the
 * tables), so no decision id: replay removes them from the golden's db side
 * effects (withoutDroppedColumns), and replay.test.ts checks that each one
 * is gone from the database and still in some golden.
 */
export const DROPPED_COLUMNS = [
  // L4-12, migration 20261220203403_drop_connection_keyword
  { table: "namespace", column: "keywordEnabled" },
] as const;

interface DbDiff {
  created: { table: string; row: Record<string, unknown> }[];
  updated: {
    table: string;
    id: string;
    changes: Record<string, unknown>;
  }[];
  deleted: { table: string; id: string }[];
}

const isDropped = (table: string, column: string) =>
  DROPPED_COLUMNS.some((d) => d.table === table && d.column === column);

const withoutDropped = (table: string, values: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(values).filter(([column]) => !isDropped(table, column)),
  );

/** A golden's recording as the current tables would record it. */
export const withoutDroppedColumns = (recording: Recording): Recording => {
  const db = recording.sideEffects.db as DbDiff | undefined;
  if (!db) return recording;
  return {
    ...recording,
    sideEffects: {
      ...recording.sideEffects,
      db: {
        created: db.created.map(({ table, row }) => ({
          table,
          row: withoutDropped(table, row),
        })),
        // an update of dropped columns only is no update now
        updated: db.updated
          .map((update) => ({
            ...update,
            changes: withoutDropped(update.table, update.changes),
          }))
          .filter((update) => Object.keys(update.changes).length > 0),
        deleted: db.deleted,
      },
    },
  };
};

type Snapshot = Map<string, Map<string, Record<string, unknown>>>;

/** Every row as JSON (timestamps as text, so the process time zone has no effect). */
const snapshotDb = async (): Promise<Snapshot> => {
  const pool = getTestPool();
  const snapshot: Snapshot = new Map();
  for (const table of TABLES) {
    const { rows } = await pool.query<{ row: Record<string, unknown> }>(
      `SELECT to_jsonb(t) AS row FROM "${table}" t ORDER BY t.id`,
    );
    snapshot.set(
      table,
      new Map(rows.map(({ row }) => [String(row.id), row] as const)),
    );
  }
  return snapshot;
};

const diffDb = (before: Snapshot, after: Snapshot) => {
  const created: { table: string; row: Record<string, unknown> }[] = [];
  const updated: {
    table: string;
    id: string;
    changes: Record<string, [unknown, unknown]>;
  }[] = [];
  const deleted: { table: string; id: string }[] = [];

  for (const table of TABLES) {
    const was = before.get(table)!;
    const now = after.get(table)!;
    for (const [id, row] of now) {
      const old = was.get(id);
      if (!old) {
        created.push({ table, row });
        continue;
      }
      const changes: Record<string, [unknown, unknown]> = {};
      for (const column of Object.keys(row)) {
        if (JSON.stringify(old[column]) !== JSON.stringify(row[column])) {
          changes[column] = [old[column], row[column]];
        }
      }
      if (Object.keys(changes).length > 0) updated.push({ table, id, changes });
    }
    for (const id of was.keys()) {
      if (!now.has(id)) deleted.push({ table, id });
    }
  }
  return { created, updated, deleted };
};

/** Clears what the primes recorded; caches (Redis, runtime cache) stay warm. */
const clearRecorders = () => {
  triggerRecorder.runs = [];
  posthogSink.events = [];
  s3Fake.writes = [];
  engineProviders.calls = [];
  vercelFunctionsFake.expiredTags = [];
  vercelFunctionsFake.rejected = [];
  fetchFake.unexpected = [];
  stripeFake.calls = [];
  resendSink.emails = [];
};

const seedFor = (name: string) =>
  createHash("sha256").update(name).digest().readUInt32LE(0);

const readBody = async (response: Response) => {
  const text = await response.text();
  if (text === "") return { bodyText: "" };
  try {
    return { body: JSON.parse(text) as unknown };
  } catch {
    return { bodyText: text };
  }
};

/** Webhook events: US sends the event in the task payload, EU stores it in Redis. */
const webhookEvents = async () => {
  const events: { event: unknown; stored?: unknown }[] = [];
  for (const run of triggerRecorder.runs) {
    if (run.taskId !== "send-webhook") continue;
    const payload = run.payload as {
      event?: string;
      eventId?: string;
      payload?: unknown;
    };
    if (payload.event) {
      events.push({ event: payload.event });
    } else if (payload.eventId) {
      const stored = await getRedisJson<{ event?: string }>(
        `webhook-event:${payload.eventId}`,
      );
      events.push({ event: stored?.event, stored });
    }
  }
  return events;
};

export const runCase = async (
  target: ContractTarget,
  testCase: ContractCase,
  mount: Mount,
) => {
  const { region } = target;
  await resetState();
  await seedWorld(region);
  await testCase.setup?.({ region });

  const restoreRandom = seedMathRandom(seedFor(testCase.name));
  try {
    for (const prime of testCase.prime ?? []) {
      await target.fetch(toApiRequest(prime, region), mount);
    }
    clearRecorders();

    const before = await snapshotDb();
    const startedAt = Date.now();
    const request = toApiRequest(testCase, region);
    const response = await target.fetch(request, mount);
    const body = await readBody(response);
    const after = await snapshotDb();

    const normalizer = createNormalizer({ startedAt, endedAt: Date.now() });
    const recording: Recording = {
      response: {
        status: response.status,
        headers: normalizer.headers(response.headers),
        ...body,
      },
      sideEffects: {
        trigger: triggerRecorder.runs.map(({ taskId, payload, options }) => ({
          taskId,
          payload,
          options: options ?? null,
        })),
        webhooks: await webhookEvents(),
        db: diffDb(before, after),
        posthog: posthogSink.events,
        s3: s3Fake.writes,
        cache: {
          // next/cache tag revalidations: none since the Redis cache replaced
          // it (L2-04); the key stays so earlier goldens keep matching
          revalidatedTags: [],
          expiredTags: vercelFunctionsFake.expiredTags,
        },
        providers: engineProviders.calls,
        ...(vercelFunctionsFake.rejected.length > 0 && {
          backgroundErrors: vercelFunctionsFake.rejected,
        }),
        ...(fetchFake.unexpected.length > 0 && {
          unexpectedFetches: fetchFake.unexpected,
        }),
        ...(stripeFake.calls.length > 0 && { stripe: stripeFake.calls }),
        ...(resendSink.emails.length > 0 && { emails: resendSink.emails }),
      },
    };

    return {
      request,
      contentType: response.headers.get("content-type"),
      recording: normalizer.value(recording) as Recording,
    };
  } finally {
    restoreRandom();
  }
};

export const toGolden = (
  op: string,
  testCase: ContractCase,
  region: Region,
  request: ApiRequest,
  recording: Recording,
): Golden => {
  let body: unknown = request.body;
  if (typeof body === "string") {
    try {
      body = { $raw: body, $json: JSON.parse(body) as unknown };
    } catch {
      body = { $raw: body };
    }
  }
  return {
    op,
    case: testCase.name,
    title: testCase.title,
    region,
    ...(testCase.ref && { ref: testCase.ref }),
    request: {
      method: request.method,
      path: request.path,
      headers: request.headers ?? {},
      ...(body !== undefined && { body }),
    },
    ...recording,
  };
};
