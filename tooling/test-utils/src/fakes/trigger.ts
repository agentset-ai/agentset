import { createCounter, globalSlot } from "./state";

export interface TriggeredRun {
  taskId: string;
  payload: unknown;
  options?: Record<string, unknown>;
  runId: string;
  batchId?: string;
}

/** Records every task trigger (task id, payload, tags, priority, region, ...). */
export const triggerRecorder = globalSlot("trigger", () => {
  const ids = createCounter();
  return {
    runs: [] as TriggeredRun[],
    /** When set, the next trigger calls reject with this error. */
    failWith: undefined as Error | undefined,
    nextRunId: () => ids.next("run_test_"),
    nextBatchId: () => ids.next("batch_test_"),
    reset() {
      this.runs = [];
      this.failWith = undefined;
      ids.reset();
    },
  };
});

const trigger = async (
  taskId: string,
  payload: unknown,
  options?: Record<string, unknown>,
) => {
  if (triggerRecorder.failWith) throw triggerRecorder.failWith;
  const runId = triggerRecorder.nextRunId();
  triggerRecorder.runs.push({ taskId, payload, options, runId });
  return { id: runId, taskIdentifier: taskId, publicAccessToken: "pat_test" };
};

const batchTrigger = async (
  taskId: string,
  items: { payload: unknown; options?: Record<string, unknown> }[],
) => {
  if (triggerRecorder.failWith) throw triggerRecorder.failWith;
  const batchId = triggerRecorder.nextBatchId();
  const runs = items.map((item) => {
    const runId = triggerRecorder.nextRunId();
    triggerRecorder.runs.push({
      taskId,
      payload: item.payload,
      options: item.options,
      runId,
      batchId,
    });
    return { id: runId, taskIdentifier: taskId };
  });
  return {
    batchId,
    runCount: runs.length,
    runs,
    publicAccessToken: "pat_test",
  };
};

const notSupported = (name: string) => () => {
  throw new Error(`tasks.${name} is not supported by the test fake`);
};

export const fakeTasks = {
  trigger,
  batchTrigger,
  triggerAndWait: notSupported("triggerAndWait"),
  batchTriggerAndWait: notSupported("batchTriggerAndWait"),
};

/** `vi.mock("@trigger.dev/sdk", triggerSdkMock)` */
export const triggerSdkMock = async (
  importOriginal: () => Promise<Record<string, unknown>>,
) => ({ ...(await importOriginal()), tasks: fakeTasks });
