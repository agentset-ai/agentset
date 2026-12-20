import { afterEach, describe, expect, it, vi } from "vitest";

const checkRuntimeTimezone = vi.hoisted(() => vi.fn());
vi.mock("@agentset/db/timezone", () => ({ checkRuntimeTimezone }));

afterEach(() => {
  vi.unstubAllEnvs();
  checkRuntimeTimezone.mockClear();
});

describe("instrumentation register()", () => {
  it("logs the runtime zone on the Node server, not at import (GR11)", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("@/instrumentation");
    expect(checkRuntimeTimezone).not.toHaveBeenCalled();

    await register();
    expect(checkRuntimeTimezone).toHaveBeenCalledExactlyOnceWith("web");
  });

  it("skips the edge runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    const { register } = await import("@/instrumentation");
    await register();
    expect(checkRuntimeTimezone).not.toHaveBeenCalled();
  });
});
