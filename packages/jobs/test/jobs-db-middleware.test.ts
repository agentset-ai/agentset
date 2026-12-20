import { describe, expect, it, vi } from "vitest";

type Middleware = (args: {
  ctx: { run: { region: string }; environment: { type: string } };
  next: () => Promise<void>;
}) => Promise<void>;

const mocks = vi.hoisted(() => ({
  calls: [] as string[],
  middleware: undefined as Middleware | undefined,
}));

vi.mock("@trigger.dev/sdk", () => ({
  locals: {
    create: () => ({}),
    set: (_key: unknown, value: unknown) => value,
    getOrThrow: () => undefined,
  },
  tasks: {
    middleware: (_name: string, fn: Middleware) => {
      mocks.middleware = fn;
    },
    onWait: vi.fn(),
    onResume: vi.fn(),
  },
}));
vi.mock("@agentset/db/trigger", () => ({
  createTriggerPrisma: () => ({
    $connect: () => Promise.resolve(void mocks.calls.push("connect")),
    $disconnect: () => Promise.resolve(void mocks.calls.push("disconnect")),
  }),
}));
vi.mock("@agentset/db/timezone", () => ({
  checkRuntimeTimezone: (entry: string) => void mocks.calls.push(`tz:${entry}`),
}));
vi.mock("../src/region-guard", () => ({
  assertJobsRunRegion: () => void mocks.calls.push("region"),
  assertJobsEuConfig: () => void mocks.calls.push("eu-config"),
}));

describe('tasks.middleware("db")', () => {
  it("logs the runtime zone per run, after the region guards, never at import (GR11)", async () => {
    await import("../src/db");
    expect(mocks.calls).toEqual([]);

    await mocks.middleware!({
      ctx: {
        run: { region: "us-east-1" },
        environment: { type: "PRODUCTION" },
      },
      next: () => Promise.resolve(void mocks.calls.push("run")),
    });
    expect(mocks.calls).toEqual([
      "region",
      "eu-config",
      "tz:jobs",
      "connect",
      "run",
      "disconnect",
    ]);
  });
});
