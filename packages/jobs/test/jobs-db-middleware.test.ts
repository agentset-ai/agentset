import { beforeEach, describe, expect, it, vi } from "vitest";

type Middleware = (args: {
  ctx: { run: { region: string }; environment: { type: string } };
  next: () => Promise<void>;
}) => Promise<void>;
type Hook = () => Promise<void>;

const mocks = vi.hoisted(() => ({
  calls: [] as string[],
  middleware: undefined as Middleware | undefined,
  onWait: undefined as Hook | undefined,
  onResume: undefined as Hook | undefined,
  locals: new Map<unknown, unknown>(),
  seen: [] as unknown[],
  failClose: false,
}));

vi.mock("@trigger.dev/sdk", () => ({
  locals: {
    create: () => ({}),
    set: (key: unknown, value: unknown) => {
      mocks.locals.set(key, value);
      return value;
    },
    getOrThrow: (key: unknown) => mocks.locals.get(key),
  },
  tasks: {
    middleware: (_name: string, fn: Middleware) => {
      mocks.middleware = fn;
    },
    onWait: (_name: string, fn: Hook) => {
      mocks.onWait = fn;
    },
    onResume: (_name: string, fn: Hook) => {
      mocks.onResume = fn;
    },
  },
}));
vi.mock("@agentset/db/trigger", () => ({
  createTriggerClients: () => {
    const record = (call: string) => () =>
      Promise.resolve(void mocks.calls.push(call));
    return {
      prisma: "prisma",
      drizzle: "drizzle",
      connect: record("connect"),
      suspend: record("suspend"),
      resume: record("resume"),
      close: () => {
        mocks.calls.push("close");
        return mocks.failClose
          ? Promise.reject(new Error("close failed"))
          : Promise.resolve();
      },
    };
  },
}));
vi.mock("@agentset/db/timezone", () => ({
  checkRuntimeTimezone: (entry: string) => void mocks.calls.push(`tz:${entry}`),
}));
vi.mock("../src/region-guard", () => ({
  assertJobsRunRegion: () => void mocks.calls.push("region"),
  assertJobsEuConfig: () => void mocks.calls.push("eu-config"),
}));

const ctx = {
  run: { region: "us-east-1" },
  environment: { type: "PRODUCTION" },
};

beforeEach(() => {
  mocks.calls = [];
  mocks.failClose = false;
});

describe('tasks.middleware("db")', () => {
  it("logs the runtime zone per run, after the region guards, never at import (GR11)", async () => {
    const { getDb, getDrizzle } = await import("../src/db");
    expect(mocks.calls).toEqual([]);

    await mocks.middleware!({
      ctx,
      next: () => {
        mocks.seen = [getDb(), getDrizzle()];
        mocks.calls.push("run");
        return Promise.resolve();
      },
    });
    expect(mocks.calls).toEqual([
      "region",
      "eu-config",
      "tz:jobs",
      "connect",
      "run",
      "close",
    ]);
    expect(mocks.seen).toEqual(["prisma", "drizzle"]);
  });

  it("closes the run's pool when the run fails, and keeps the run's error", async () => {
    await import("../src/db");
    mocks.failClose = true;

    await expect(
      mocks.middleware!({
        ctx,
        next: () => Promise.reject(new Error("task failed")),
      }),
    ).rejects.toThrow("task failed");
    expect(mocks.calls.at(-1)).toBe("close");
  });

  it("does not fail a finished run when closing fails", async () => {
    await import("../src/db");
    mocks.failClose = true;

    await mocks.middleware!({ ctx, next: () => Promise.resolve() });
    expect(mocks.calls.at(-1)).toBe("close");
  });

  it("ends the pool on wait and rebuilds on resume", async () => {
    await import("../src/db");
    await mocks.middleware!({
      ctx,
      next: async () => {
        await mocks.onWait!();
        await mocks.onResume!();
      },
    });
    expect(mocks.calls.slice(3)).toEqual([
      "connect",
      "suspend",
      "resume",
      "close",
    ]);
  });
});
