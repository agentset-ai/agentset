import { Redis } from "@upstash/redis";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getHarnessConfig, workerRedisToken } from "@agentset/test-utils";

// Runs the real rate limiter against Redis behind the harness's Upstash REST
// proxy (serverless-redis-http), on this worker's logical DB.
const loadLimits = async () => {
  vi.resetModules();
  vi.doMock("@agentset/api/redis", () => ({
    redis: new Redis({
      url: getHarnessConfig().srhUrl,
      token: workerRedisToken(),
    }),
  }));

  return import("@agentset/api/hosting/limits");
};

const visitor = (ip: string) =>
  new Request("https://docs.example.com/api/hosting-search", {
    headers: { "x-forwarded-for": ip },
  });

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock("@agentset/api/redis");
});

describe("hosting visitor limits on redis", () => {
  it("allows 30 requests a minute per visitor, route and hosting", async () => {
    // The limiter takes its clock from Date.now(). Freeze it just after a
    // minute starts so all 34 calls land in one window: across a boundary the
    // sliding window rounds the previous window's share down and lets a 31st
    // call through.
    vi.useFakeTimers({
      toFake: ["Date"],
      now: Math.floor(Date.now() / 60_000) * 60_000 + 1_000,
    });
    const { limitHostingVisitor } = await loadLimits();
    // unique per run so reruns start from an empty window
    const hostingId = `hosting_${crypto.randomUUID()}`;
    const ip = "203.0.113.7";

    for (let i = 0; i < 30; i++) {
      await limitHostingVisitor(visitor(ip), "hosting-search", hostingId);
    }

    await expect(
      limitHostingVisitor(visitor(ip), "hosting-search", hostingId),
    ).rejects.toMatchObject({
      code: "rate_limit_exceeded",
      message: "Too many requests.",
    });

    // other visitors, routes and hostings have their own windows
    await expect(
      limitHostingVisitor(visitor("203.0.113.8"), "hosting-search", hostingId),
    ).resolves.toBeUndefined();
    await expect(
      limitHostingVisitor(visitor(ip), "hosting-chat", hostingId),
    ).resolves.toBeUndefined();
    await expect(
      limitHostingVisitor(visitor(ip), "hosting-search", `${hostingId}_2`),
    ).resolves.toBeUndefined();
  });
});
