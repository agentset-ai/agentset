import type { Region } from "@agentset/test-utils/region";

import type { Recording } from "./types";
import { readGolden } from "./record";
import { DOCDONE_PROPERTIES, jobCreatedAt } from "./world";

/**
 * The decision register ids (LEAN-PLAN §3) approved to change public API
 * behaviour (GR2). An override names one of them; adding an id here needs
 * the decision and its docs changelog entry first.
 */
export const APPROVED_DECISIONS = [
  "PO-Q13",
  "B-1",
  "B-3",
  "B-4",
  "B-5",
  "B-7",
  "B-10",
  "B-11",
  "B-13",
  "S-4",
  "RT-C11",
] as const;
export type Decision = (typeof APPROVED_DECISIONS)[number];

/**
 * Intentional differences from a golden, each allowed by a decision. The
 * goldens stay the baseline recorded from the legacy handlers.
 *
 * `case`: `<op>/<case>` (both regions) or `<region>/<op>/<case>`.
 * `decision`: the decision register id that allows the change (e.g. "B-1").
 * `patch`: edits a copy of the golden's recording; the rest of the golden
 * still applies. Preferred over `expected`.
 * `expected`: replaces the golden's `response` and/or `sideEffects` (whole
 * values, normalized like goldens), applied after `patch`.
 * Several overrides of one case apply in list order, each on the result of
 * the one before.
 */
export interface Override {
  case: string;
  decision: Decision;
  patch?: (golden: Recording) => Recording;
  expected?: Partial<Recording>;
}

interface TriggerRun {
  options: Record<string, unknown> | null;
}

// PO Q13 (L1-06): enterprise ingest jobs get the highest queue priority
// (48 h): `priority: 172800` on the Trigger run, right after `tags` (key
// order as sent: stableJson keeps it).
const enterprisePriority = (golden: Recording): Recording => {
  const [run] = golden.sideEffects.trigger as [TriggerRun];
  const { tags, ...rest } = run.options ?? {};
  run.options = { tags, priority: 172800, ...rest };
  return golden;
};

// B-4 (L2-04): the Redis namespace cache revives dates, so a request served
// from it answers like the first read (the `ok` case); only the rate limit
// counter is one lower. The delete case then gets B-1 (below).
const likeFirstRead =
  (region: Region, op: string) =>
  (golden: Recording): Recording => {
    const first = readGolden(region, op, "ok");
    if (!first) throw new Error(`no golden for ${region}/${op}/ok`);
    return {
      response: {
        ...first.response,
        headers: {
          ...first.response.headers,
          "x-ratelimit-remaining":
            golden.response.headers["x-ratelimit-remaining"]!,
        },
      },
      sideEffects: first.sideEffects,
    };
  };

interface PosthogEvent {
  type: string;
  properties?: Record<string, unknown>;
}

interface GoldenRef {
  op: string;
  case: string;
}

// B-1: a DELETE that answered 500 after deleting answers 200 with the
// resource and sends the PostHog `api_request` event the 500 lost. The body
// and the event read like the GET golden `read`: deleteNamespace (L2-06)
// returns a fresh row whose documented fields read like GET's;
// deleteHosting (L2-07) returns the configuration read before the delete.
// Side effects and headers are otherwise the golden's.
const answersLikeRead =
  (region: Region, read: GoldenRef, deletion: GoldenRef, routeName: string) =>
  (golden: Recording): Recording => {
    const readGoldenFile = readGolden(region, read.op, read.case);
    const deleteGoldenFile = readGolden(region, deletion.op, deletion.case);
    if (!readGoldenFile || !deleteGoldenFile) {
      throw new Error(
        `no golden for ${region} B-1 ${deletion.op}/${deletion.case} or ${read.op}/${read.case}`,
      );
    }
    const posthog = (readGoldenFile.sideEffects.posthog as PosthogEvent[]).map(
      (event) =>
        event.type === "capture"
          ? {
              ...event,
              properties: {
                ...event.properties,
                routeName,
                pathname: deleteGoldenFile.request.path,
                method: "DELETE",
              },
            }
          : event,
    );
    return {
      response: {
        ...golden.response,
        status: 200,
        body: readGoldenFile.response.body,
      },
      sideEffects: { ...golden.sideEffects, posthog },
    };
  };

interface DbUpdate {
  table: string;
  id: string;
  changes: Record<string, [unknown, unknown]>;
}

// B-11 (L2-09): `rerankLimit` alone on a hosting without a rerank config is
// stored under the default reranker (the model GET shows for a missing
// config) instead of alone, so the update answers 200 like the
// `empty-object` update of the same hosting (body, PostHog event), with
// that config. The write is the golden's plus the model.
const DEFAULT_RERANKER = "cohere:rerank-v4.0-pro";
const storesUnderDefaultModel =
  (region: Region) =>
  (golden: Recording): Recording => {
    const like = readGolden(region, "updateHosting", "empty-object");
    if (!like)
      throw new Error(`no golden for ${region}/updateHosting/empty-object`);
    const body = like.response.body as {
      success: true;
      data: Record<string, unknown>;
    };
    const db = golden.sideEffects.db as { updated: DbUpdate[] };
    const [update] = db.updated as [DbUpdate];
    const [before, after] = update.changes.rerankConfig as [
      null,
      { limit: number },
    ];
    update.changes.rerankConfig = [
      before,
      { limit: after.limit, model: DEFAULT_RERANKER },
    ];
    return {
      response: {
        ...golden.response,
        status: 200,
        body: {
          ...body,
          data: {
            ...body.data,
            rerankConfig: { model: DEFAULT_RERANKER, limit: after.limit },
          },
        },
      },
      sideEffects: { ...golden.sideEffects, posthog: like.sideEffects.posthog },
    };
  };

interface WebhookEvent {
  event: string;
  data: Record<string, unknown>;
}

interface RecordedRun {
  taskId: string;
  payload: { event?: string; payload?: WebhookEvent };
}

interface ResyncJob {
  id: string;
  name: string | null;
  error: string | null;
}

// RT-C11 (L2-09, PO Q12): a re-ingest emits `ingest_job.queued_for_resync`
// for every principal (only the dashboard did). The world webhook subscribes
// to it (world.ts), so a send-webhook run follows the re-ingest run. It reads
// like deleteIngestJob's `ingest_job.queued_for_deletion` run (same webhook,
// the case's first event id; US sends the event, EU stores it), with this
// event and the re-ingested job.
const RESYNC_EVENT = "ingest_job.queued_for_resync";
const JOB_DONE: ResyncJob = { id: "jobdone", name: "Handbook", error: null };
const RESYNC_CASES: Record<string, ResyncJob> = {
  ok: JOB_DONE,
  "junk-body-ignored": JOB_DONE,
  "sdk-options-body-ignored": JOB_DONE,
  "failed-job": { id: "jobfailed", name: null, error: "Parsing failed" },
  "queued-job": { id: "jobqueued", name: null, error: null },
};
const resyncEvent = (event: WebhookEvent, job: ResyncJob): WebhookEvent => ({
  ...event,
  event: RESYNC_EVENT,
  data: {
    ...event.data,
    id: `job_${job.id}`,
    name: job.name,
    status: "QUEUED_FOR_RESYNC",
    error: job.error,
    createdAt: jobCreatedAt(job.id).toISOString(),
  },
});
const queuesResyncWebhook =
  (region: Region, job: ResyncJob) =>
  (golden: Recording): Recording => {
    const template = readGolden(region, "deleteIngestJob", "ok");
    if (!template)
      throw new Error(`no golden for ${region}/deleteIngestJob/ok`);
    const run = (template.sideEffects.trigger as RecordedRun[]).find(
      (r) => r.taskId === "send-webhook",
    )!;
    const [entry] = template.sideEffects.webhooks as [
      { event: string; stored?: WebhookEvent },
    ];
    const { payload } = run;
    const webhookRun = {
      ...run,
      payload: payload.payload
        ? {
            ...payload,
            event: RESYNC_EVENT,
            payload: resyncEvent(payload.payload, job),
          }
        : payload,
    };
    const webhook = entry.stored
      ? { event: RESYNC_EVENT, stored: resyncEvent(entry.stored, job) }
      : { event: RESYNC_EVENT };
    return {
      ...golden,
      sideEffects: {
        ...golden.sideEffects,
        trigger: [...(golden.sideEffects.trigger as unknown[]), webhookRun],
        webhooks: [webhook],
      },
    };
  };

// S-4 (L2-09, PO Q3): API keys get BYO provider credentials masked, as
// sessions do: `apiKey` in a namespace's embeddingConfig/vectorStoreConfig
// becomes "••••" + its last 4 characters ("••••" alone under 12
// characters); the key stays, so SDK models still parse.
const maskedKey = (key: string) =>
  key.length >= 12 ? `••••${key.slice(-4)}` : "••••";
const masksProviderKeys = (golden: Recording): Recording => {
  const mask = (namespace: Record<string, unknown>) => {
    for (const column of ["embeddingConfig", "vectorStoreConfig"]) {
      const config = namespace[column] as { apiKey?: unknown } | null;
      if (typeof config?.apiKey === "string") {
        namespace[column] = { ...config, apiKey: maskedKey(config.apiKey) };
      }
    }
  };
  const { data } = golden.response.body as {
    data: Record<string, unknown> | Record<string, unknown>[];
  };
  for (const namespace of Array.isArray(data) ? data : [data]) mask(namespace);
  return golden;
};

/** Cases whose namespace output carries a provider apiKey (US creates drop configs, B-6). */
const S4_CASES: Record<Region, Record<string, string[]>> = {
  us: {
    listNamespaces: ["ok", "remaining-counts-down", "tenant-64-chars"],
    getNamespace: ["own-store-config"],
    deleteNamespace: ["prefixed-id"],
  },
  eu: {
    listNamespaces: [
      "ok",
      "free-org",
      "remaining-counts-down",
      "tenant-64-chars",
    ],
    getNamespace: ["ok", "cache-hit", "own-store-config", "prefixed-id"],
    createNamespace: [
      "own-turbopuffer",
      "own-pinecone",
      "form-content-type",
      "slug-normalized",
      "unknown-keys-stripped",
    ],
    updateNamespace: [
      "rename",
      "empty-object",
      "slug-normalized",
      "after-cached-read",
    ],
    updateNamespacePut: ["rename", "empty-object"],
    deleteNamespace: [
      "ok",
      "after-cached-read",
      "junk-body-ignored",
      "sdk-options-body-ignored",
      "prefixed-id",
    ],
  },
};

/** deleteNamespace cases that reach the delete, and the GET golden of their namespace. */
const B1_NAMESPACE_CASES = {
  ok: "ok",
  "after-cached-read": "ok",
  "junk-body-ignored": "ok",
  "sdk-options-body-ignored": "ok",
  "prefixed-id": "own-store-config",
} as const;

/** deleteHosting cases that reach the delete (all of the docs namespace). */
const B1_HOSTING_CASES = [
  "ok",
  "junk-body-ignored",
  "sdk-options-body-ignored",
] as const;

interface ListRow {
  id: string;
  createdAt: string;
  status: string;
}

interface ListBody {
  success: true;
  data: ListRow[];
  pagination: {
    nextCursor: string | null;
    prevCursor: string | null;
    hasMore: boolean;
  };
}

/** A cursor as goldens record it (normalize.ts): `cursor(<id>@<ms>)`. */
const goldenCursor = (row: ListRow) =>
  `cursor(${row.id}@${Date.parse(row.createdAt)})`;

/** Every nsdocs row of a list op, newest first: its `defaults` golden. */
const defaultRows = (region: Region, op: string) => {
  const body = readGolden(region, op, "defaults")?.response.body as
    ListBody | undefined;
  if (!body) throw new Error(`no golden for ${region}/${op}/defaults`);
  return body.data;
};

/**
 * The response body with `rows` (picked from defaultRows) as the page, and
 * cursors from the visible edges like paginateResults.
 */
const listPage =
  (
    region: Region,
    op: string,
    pick: (rows: ListRow[]) => ListRow[],
    hasMore: boolean,
  ) =>
  (golden: Recording): Recording => {
    const data = pick(defaultRows(region, op));
    const first = data[0];
    const last = data.at(-1);
    const body: ListBody = {
      success: true,
      data,
      pagination: {
        nextCursor: hasMore && last ? goldenCursor(last) : null,
        prevCursor: first ? goldenCursor(first) : null,
        hasMore,
      },
    };
    return { ...golden, response: { ...golden.response, body } };
  };

const byIds = (ids: readonly string[]) => (rows: ListRow[]) =>
  ids.map((id) => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new Error(`${id} is not a defaults row`);
    return row;
  });

// B-7: a backward page drops the extra row from the far end of the scan,
// not the row next to the cursor
const B7_BACKWARD_PAGES = {
  // perPage=1 before docqueued (newest first)
  listDocuments: ["doc_docdeleting"],
  // perPage=2 before jobtenant (newest first)
  listIngestJobs: ["job_jobprocessing", "job_jobqueued"],
} as const;

// B-5: the list leaves out namespaces being deleted (nsdeleting)
const withoutDeletingNamespace = (golden: Recording): Recording => {
  const body = golden.response.body as { data: { id: string }[] };
  body.data = body.data.filter((namespace) => namespace.id !== "ns_nsdeleting");
  return golden;
};

// B-10: repeated `statuses` keys add up (legacy: the last one won):
// `statuses=COMPLETED&statuses=FAILED` lists both, newest first
const completedOrFailed = (rows: ListRow[]) =>
  rows.filter((row) => ["COMPLETED", "FAILED"].includes(row.status));

// B-13: a cursor that does not decode (legacy: 500) and a non-integer
// perPage (legacy: 200, the row count truncated) are 422s, answered like
// any other bad query (the op's `statuses-invalid` golden) with zod's message
const unprocessable =
  (region: Region, op: string, message: string) =>
  (golden: Recording): Recording => {
    const invalid = readGolden(region, op, "statuses-invalid");
    if (!invalid)
      throw new Error(`no golden for ${region}/${op}/statuses-invalid`);
    const body = structuredClone(invalid.response.body) as {
      error: { message: string };
    };
    body.error.message = message;
    return {
      ...golden,
      response: { ...invalid.response, body },
      sideEffects: invalid.sideEffects,
    };
  };

const B13_CASES = {
  "invalid-cursor": "custom: cursor: Invalid cursor",
  "per-page-fraction":
    "invalid_type: perPage: Invalid input: expected int, received number",
} as const;

/** listNamespaces cases of the org with nsdeleting (both regions). */
const B5_CASES = ["ok", "remaining-counts-down", "tenant-64-chars"] as const;

interface DocumentRow {
  id: string;
  properties: unknown;
}

// B-3: `properties` reads the stored `documentProperties` (legacy always
// answered null); docdone is the only world document with any
const withDocumentProperties = (golden: Recording): Recording => {
  const { data } = golden.response.body as {
    data: DocumentRow | DocumentRow[];
  };
  for (const document of [data].flat()) {
    if (document.id === "doc_docdone") {
      document.properties = { ...DOCDONE_PROPERTIES };
    }
  }
  return golden;
};

/** Cases whose body has docdone (both regions). */
const B3_CASES = {
  getDocument: ["ok", "raw-id"],
  deleteDocument: ["ok", "junk-body-ignored", "sdk-options-body-ignored"],
  listDocuments: [
    "defaults",
    "ingest-job-filter",
    "ingest-job-filter-raw",
    "statuses-csv",
    "statuses-repeated", // after B-10
  ],
} as const;

export const overrides: Override[] = [
  {
    case: "us/createIngestJob/enterprise",
    decision: "PO-Q13",
    patch: enterprisePriority,
  },
  {
    case: "eu/createIngestJob/enterprise",
    decision: "PO-Q13",
    patch: enterprisePriority,
  },
  ...(["us", "eu"] as const).flatMap((region): Override[] => [
    {
      case: `${region}/getNamespace/cache-hit`,
      decision: "B-4",
      patch: likeFirstRead(region, "getNamespace"),
    },
    {
      case: `${region}/deleteNamespace/after-cached-read`,
      decision: "B-4",
      patch: likeFirstRead(region, "deleteNamespace"),
    },
  ]),
  // after B-4: after-cached-read becomes the ok case first
  ...(["us", "eu"] as const).flatMap((region) =>
    Object.entries(B1_NAMESPACE_CASES).map(([name, getCase]): Override => ({
      case: `${region}/deleteNamespace/${name}`,
      decision: "B-1",
      patch: answersLikeRead(
        region,
        { op: "getNamespace", case: getCase },
        { op: "deleteNamespace", case: name },
        "DELETE /v1/namespace/[namespaceId]",
      ),
    })),
  ),
  ...(["us", "eu"] as const).flatMap((region) =>
    B1_HOSTING_CASES.map((name): Override => ({
      case: `${region}/deleteHosting/${name}`,
      decision: "B-1",
      patch: answersLikeRead(
        region,
        { op: "getHosting", case: "ok" },
        { op: "deleteHosting", case: name },
        "DELETE /v1/namespace/[namespaceId]/hosting",
      ),
    })),
  ),
  ...(["us", "eu"] as const).flatMap((region) =>
    Object.entries(B7_BACKWARD_PAGES).map(([op, ids]): Override => ({
      case: `${region}/${op}/cursor-backward`,
      decision: "B-7",
      patch: listPage(region, op, byIds(ids), true),
    })),
  ),
  ...(["us", "eu"] as const).flatMap((region) =>
    ["listDocuments", "listIngestJobs"].map((op): Override => ({
      case: `${region}/${op}/statuses-repeated`,
      decision: "B-10",
      patch: listPage(region, op, completedOrFailed, false),
    })),
  ),
  ...(["us", "eu"] as const).flatMap((region) =>
    ["listDocuments", "listIngestJobs"].flatMap((op) =>
      Object.entries(B13_CASES).map(([name, message]): Override => ({
        case: `${region}/${op}/${name}`,
        decision: "B-13",
        patch: unprocessable(region, op, message),
      })),
    ),
  ),
  ...B5_CASES.map((name): Override => ({
    case: `listNamespaces/${name}`,
    decision: "B-5",
    patch: withoutDeletingNamespace,
  })),
  // after B-7/B-10: also on bodies those overrides build from raw goldens
  ...Object.entries(B3_CASES).flatMap(([op, names]) =>
    names.map((name): Override => ({
      case: `${op}/${name}`,
      decision: "B-3",
      patch: withDocumentProperties,
    })),
  ),
  ...(["us", "eu"] as const).map((region): Override => ({
    case: `${region}/updateHosting/rerank-limit-only`,
    decision: "B-11",
    patch: storesUnderDefaultModel(region),
  })),
  ...(["us", "eu"] as const).flatMap((region) =>
    Object.entries(RESYNC_CASES).map(([name, job]): Override => ({
      case: `${region}/reIngestJob/${name}`,
      decision: "RT-C11",
      patch: queuesResyncWebhook(region, job),
    })),
  ),
  // last: masks the bodies the B-4 and B-1 overrides above produce
  ...Object.entries(S4_CASES).flatMap(([region, ops]) =>
    Object.entries(ops).flatMap(([op, names]) =>
      names.map((name): Override => ({
        case: `${region}/${op}/${name}`,
        decision: "S-4",
        patch: masksProviderKeys,
      })),
    ),
  ),
];
