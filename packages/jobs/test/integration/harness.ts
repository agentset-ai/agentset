/**
 * Runs the jobs' Trigger.dev tasks in-process on the slot's Postgres and
 * Redis, the way the SDK runs them: the payload parsed with the task's
 * schema, the global "db" middleware (src/db.ts) around `run` and
 * `onFailure`, onWait/onResume around every wait (`batchTriggerAndWait`,
 * `wait.forToken`, `wait.until`, `retry.fetch` between attempts), child
 * runs with a database of their own. One attempt per run (retries are the
 * SDK's).
 *
 * Provider SDKs, S3, Stripe and the partition API are fakes
 * (@agentset/test-utils/fakes); webhook deliveries are recorded by the
 * Trigger fake (`triggerRecorder`), not sent.
 */
import type * as TriggerSdk from "@trigger.dev/sdk";
import { vi } from "vitest";

import type { FetchHandler } from "@agentset/test-utils/fakes";
import type { Region } from "@agentset/test-utils/region";
import { regionTestEnv } from "@agentset/test-utils/env";
import {
  fakeTasks,
  installFakes,
  installFetchFake,
  json,
  resetFakes,
  triggerRecorder,
  uninstallFakeModules,
} from "@agentset/test-utils/fakes";
import { getTestPool } from "@agentset/test-utils/pg";
import { getRedisJson, redisCommand } from "@agentset/test-utils/redis";
import { importForRegion } from "@agentset/test-utils/region";

export interface RunContext {
  run: { id: string; priority: number; region: string };
  environment: { type: string };
}

/** What `schemaTask(definition)` returns here. */
export interface Task<TPayload = never, TOutput = unknown> {
  id: string;
  schema: { parse: (payload: unknown) => TPayload };
  run: (payload: TPayload, params: { ctx: RunContext }) => Promise<TOutput>;
  onFailure?: (params: {
    payload: TPayload;
    error: unknown;
    ctx: RunContext;
  }) => Promise<void>;
}

export interface TaskRun {
  taskId: string;
  /** As triggered, before the schema parsed it. */
  payload: unknown;
  options: Record<string, unknown>;
  ok: boolean;
  output?: unknown;
  error?: unknown;
  /** onFailure threw (the SDK logs and ignores it). */
  hookError?: unknown;
}

type Hook = () => Promise<void>;
type Middleware = (args: {
  ctx: RunContext;
  payload: unknown;
  task: string;
  next: () => Promise<void>;
}) => Promise<void>;

interface BatchItem {
  payload: unknown;
  options?: Record<string, unknown>;
}

const RUN_REGION: Record<Region, string> = {
  us: "us-east-1",
  eu: "eu-central-1",
};

const runtime = {
  region: "us" as Region,
  middleware: undefined as Middleware | undefined,
  onWait: undefined as Hook | undefined,
  onResume: undefined as Hook | undefined,
  locals: new Map<object, unknown>(),
  /** Token id → the waitpoint's result, set when the partition API is called. */
  tokens: new Map<string, () => unknown>(),
  runs: [] as TaskRun[],
  waits: 0,
  ids: 0,
  /** Run while the triggered run's next wait pauses it (others' writes). */
  duringWait: [] as (() => Promise<unknown>)[],
  /** 1 inside the triggered run, 2 inside its children, ... */
  depth: 0,
};

/** Every run of the current test (children included), in start order. */
export const taskRuns = () => runtime.runs;
/** Waits the runs went through (each ends and rebuilds the run's pool). */
export const waitCount = () => runtime.waits;
/**
 * `write` happens while the next wait of the triggered run (not of its
 * children) pauses it, after the children it waits for.
 */
export const duringNextWait = (write: () => Promise<unknown>) => {
  runtime.duringWait.push(write);
};

/**
 * A wait: the SDK calls the onWait hooks (the run's pool ends), the run is
 * paused while `during` happens (child runs use their own clients), then
 * the onResume hooks.
 */
const waitFor = async <T>(during: () => Promise<T>): Promise<T> => {
  runtime.waits += 1;
  await runtime.onWait?.();
  const parentLocals = new Map(runtime.locals);
  try {
    const result = await during();
    if (runtime.depth === 1) await runtime.duringWait.shift()?.();
    return result;
  } finally {
    runtime.locals = parentLocals;
    await runtime.onResume?.();
  }
};

const execute = async (
  task: Task<unknown>,
  payload: unknown,
  options: Record<string, unknown> = {},
): Promise<TaskRun> => {
  const record: TaskRun = { taskId: task.id, payload, options, ok: false };
  runtime.runs.push(record);

  // the SDK serializes payloads; the task parses what arrives
  const parsed = task.schema.parse(structuredClone(payload));
  runtime.ids += 1;
  const ctx: RunContext = {
    run: {
      id: `run_task_${runtime.ids}`,
      priority: typeof options.priority === "number" ? options.priority : 0,
      region: RUN_REGION[runtime.region],
    },
    environment: { type: "PRODUCTION" },
  };

  if (!runtime.middleware) throw new Error("src/db.ts is not loaded");
  runtime.depth += 1;
  try {
    await runMiddleware(task, parsed, ctx, record);
  } finally {
    runtime.depth -= 1;
  }
  return record;
};

const runMiddleware = (
  task: Task<unknown>,
  parsed: unknown,
  ctx: RunContext,
  record: TaskRun,
) =>
  runtime.middleware!({
    ctx,
    payload: parsed,
    task: task.id,
    next: async () => {
      try {
        record.output = await task.run(parsed, { ctx });
        record.ok = true;
      } catch (error) {
        record.error = error;
        try {
          await task.onFailure?.({ payload: parsed, error, ctx });
        } catch (hookError) {
          record.hookError = hookError;
        }
      }
    },
  });

/**
 * `retry.fetch` (US send-webhook): a 3xx-5xx response is retried up to the
 * `byStatus` maxAttempts (10 at most, like the SDK), each retry a wait. A
 * thrown fetch error is not retried here.
 */
const retryFetch = async (
  url: string,
  init: RequestInit & {
    timeoutInMs?: number;
    retry?: { byStatus?: Record<string, { maxAttempts?: number }> };
  },
) => {
  const maxAttempts = Math.min(
    10,
    init.retry?.byStatus?.["300-599"]?.maxAttempts ?? 1,
  );
  const { timeoutInMs: _timeout, retry: _retry, ...request } = init;
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, request);
    if (response.status < 300 || response.status > 599) return response;
    if (attempt >= maxAttempts) return response;
    await waitFor(() => Promise.resolve());
  }
};

const createTask = (definition: Task<unknown>) => ({
  ...definition,
  batchTriggerAndWait: (items: BatchItem[]) =>
    waitFor(async () => {
      const runs = [];
      for (const item of items) {
        const run = await execute(definition, item.payload, item.options);
        runs.push(
          run.ok
            ? { ok: true, taskIdentifier: run.taskId, output: run.output }
            : { ok: false, taskIdentifier: run.taskId, error: run.error },
        );
      }
      return { runs };
    }),
});

/** `schedules.task`: the payload is the schedule's, parsed by the SDK. */
const createScheduledTask = (definition: Omit<Task<unknown>, "schema">) =>
  createTask({ ...definition, schema: { parse: (payload) => payload } });

const sdkFakes = {
  schemaTask: createTask,
  logger: {
    debug: () => undefined,
    log: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  },
  locals: {
    create: (id: string) => ({ id }),
    get: (key: object) => runtime.locals.get(key),
    getOrThrow: (key: object) => {
      if (!runtime.locals.has(key)) throw new Error("local not set");
      return runtime.locals.get(key);
    },
    set: (key: object, value: unknown) => {
      runtime.locals.set(key, value);
      return value;
    },
  },
  wait: {
    createToken: () => {
      runtime.ids += 1;
      return Promise.resolve({
        id: `waitpoint_${runtime.ids}`,
        publicAccessToken: "pat_waitpoint",
      });
    },
    forToken: (id: string) => ({
      unwrap: () =>
        waitFor(() => {
          const result = runtime.tokens.get(id);
          // what a waitpoint that times out does
          if (!result) return Promise.reject(new Error("Timed out"));
          return Promise.resolve(result());
        }),
    }),
    for: () => waitFor(() => Promise.resolve()),
    until: () => waitFor(() => Promise.resolve()),
  },
  tasks: {
    ...fakeTasks,
    middleware: (_name: string, fn: Middleware) => {
      runtime.middleware = fn;
    },
    onWait: (_name: string, fn: Hook) => {
      runtime.onWait = fn;
    },
    onResume: (_name: string, fn: Hook) => {
      runtime.onResume = fn;
    },
  },
};

const triggerSdkFake = async (importOriginal: () => Promise<unknown>) => {
  const sdk = await (importOriginal as () => Promise<typeof TriggerSdk>)();
  return {
    ...sdk,
    ...sdkFakes,
    schedules: { ...sdk.schedules, task: createScheduledTask },
    retry: { ...sdk.retry, fetch: retryFetch },
  };
};

// ------------------------------------------------------------ partition API

export interface PartitionRequest {
  path: string;
  body: Record<string, unknown>;
}

/**
 * The partition API: answers every call with a call id and, for a path in
 * `results`, completes the call's waitpoint with that result. Another
 * `status` answers with an empty JSON object; `response` replaces the answer.
 */
export const partition = {
  requests: [] as PartitionRequest[],
  status: 200,
  response: undefined as (() => Response) | undefined,
  results: {} as Record<string, (body: Record<string, unknown>) => unknown>,
  reset() {
    this.requests = [];
    this.status = 200;
    this.response = undefined;
    this.results = {};
  },
};

const partitionHandler = (): FetchHandler => ({
  host: new URL(regionTestEnv("us").PARTITION_API_URL!).host,
  handle: async (request) => {
    const path = new URL(request.url).pathname;
    const body = (await request.json()) as Record<string, unknown>;
    partition.requests.push({ path, body });
    if (partition.response) return partition.response();
    if (partition.status !== 200) return json({}, partition.status);

    const result = partition.results[path];
    if (result) {
      runtime.tokens.set(String(body.trigger_token_id), () => result(body));
    }
    return json({ call_id: `call_${partition.requests.length}` });
  },
});

// ------------------------------------------------------------------ loading

const loadModules = async () => ({
  ingest: (await import("../../src/tasks/ingest")).ingestJob,
  processDocument: (await import("../../src/tasks/process-document"))
    .processDocument,
  reIngest: (await import("../../src/tasks/re-ingest")).reIngestJob,
  seedDemoNamespace: (await import("../../src/tasks/seed-demo-namespace"))
    .seedDemoNamespace,
  deleteDocument: (await import("../../src/tasks/delete-document"))
    .deleteDocument,
  deleteIngestJob: (await import("../../src/tasks/delete-ingest-job"))
    .deleteIngestJob,
  deleteNamespace: (await import("../../src/tasks/delete-namespace"))
    .deleteNamespace,
  deleteOrganization: (await import("../../src/tasks/delete-org"))
    .deleteOrganization,
  meterOrgDocuments: (await import("../../src/tasks/meter-org-documents"))
    .meterOrgDocuments,
  sendWebhook: (await import("../../src/tasks/send-webhook")).sendWebhookTask,
  usageCron: (await import("../../src/cron/usage")).usageCronJob,
  errors: await import("../../src/errors"),
});

/** The tasks as the region's deployment runs them, on the harness. */
export const loadJobs = async (region: Region) => {
  installFakes();
  vi.doMock("@trigger.dev/sdk", triggerSdkFake);
  installFetchFake([partitionHandler()]);
  runtime.region = region;

  const modules = await importForRegion(region, loadModules, {
    env: "harness",
  });
  const asTask = (task: unknown) => task as Task<never>;

  return {
    tasks: {
      ingest: asTask(modules.ingest),
      processDocument: asTask(modules.processDocument),
      reIngest: asTask(modules.reIngest),
      seedDemoNamespace: asTask(modules.seedDemoNamespace),
      deleteDocument: asTask(modules.deleteDocument),
      deleteIngestJob: asTask(modules.deleteIngestJob),
      deleteNamespace: asTask(modules.deleteNamespace),
      deleteOrganization: asTask(modules.deleteOrganization),
      meterOrgDocuments: asTask(modules.meterOrgDocuments),
      sendWebhook: asTask(modules.sendWebhook),
      usageCron: asTask(modules.usageCron),
    },
    errors: modules.errors,
    dispose: () => {
      uninstallFakeModules();
      vi.doUnmock("@trigger.dev/sdk");
      vi.unstubAllEnvs();
    },
  };
};

export type Jobs = Awaited<ReturnType<typeof loadJobs>>;

/** Triggers `task` with `payload` and runs it to the end. */
export const runTask = (
  task: Task<never>,
  payload: unknown,
  options?: Record<string, unknown>,
) => execute(task as unknown as Task<unknown>, payload, options);

/**
 * Calls the task's onFailure hook the way the SDK does after a failed
 * attempt: inside the middleware, with the parsed payload and the error.
 */
export const runFailureHook = async (
  task: Task<never>,
  payload: unknown,
  error: unknown,
) => {
  const parsed = task.schema.parse(payload);
  const ctx: RunContext = {
    run: { id: "run_hook", priority: 0, region: RUN_REGION[runtime.region] },
    environment: { type: "PRODUCTION" },
  };
  await runtime.middleware!({
    ctx,
    payload: parsed,
    task: task.id,
    next: () => task.onFailure!({ payload: parsed, error, ctx }),
  });
};

/** Clears the runs, waitpoints and every fake. */
export const resetRuntime = async () => {
  runtime.runs = [];
  runtime.waits = 0;
  runtime.ids = 0;
  runtime.duringWait = [];
  runtime.depth = 0;
  runtime.tokens.clear();
  runtime.locals.clear();
  partition.reset();
  resetFakes();
  await redisCommand(["FLUSHDB"]);
};

// ------------------------------------------------------------------ reading

/** Rows of a query on the worker database. */
export const sql = async <T extends object>(
  text: string,
  values: unknown[] = [],
) => (await getTestPool().query<T>(text, values)).rows;

/** Writes a JSON value under `key` in the worker's Redis DB. */
export const setRedisJson = (key: string, value: unknown) =>
  redisCommand(["SET", key, JSON.stringify(value)]);

export const harnessS3Bucket = () => regionTestEnv("us").S3_BUCKET!;

export interface WebhookEvent {
  webhookId: string;
  event: string;
  data: Record<string, unknown>;
}

/**
 * The webhook deliveries the runs triggered (send-webhook): US payloads
 * carry the event, EU payloads its id (the event waits in Redis).
 */
export const webhookEvents = () =>
  Promise.all(
    triggerRecorder.runs
      .filter((run) => run.taskId === "send-webhook")
      .map(async (run) => {
        const payload = run.payload as {
          webhookId: string;
          eventId: string;
          payload?: unknown;
        };
        const body = (payload.payload ??
          (await getRedisJson(`webhook-event:${payload.eventId}`))) as {
          event: string;
          data: Record<string, unknown>;
        };
        return {
          webhookId: payload.webhookId,
          event: body.event,
          data: body.data,
        };
      }),
  );
