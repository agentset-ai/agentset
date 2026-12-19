import { Redis } from "@upstash/redis";
import { afterEach, describe, expect, it, vi } from "vitest";

// Runs the real rate limiter against Redis behind an Upstash REST proxy
// (serverless-redis-http). Skipped unless these test-only settings are given:
// TEST_SRH_URL=http://localhost:8079 TEST_SRH_TOKEN=<token> bunx vitest run hosting-limits-redis
/* eslint-disable no-restricted-properties, turbo/no-undeclared-env-vars */
const url = process.env.TEST_SRH_URL;
const token = process.env.TEST_SRH_TOKEN;
/* eslint-enable no-restricted-properties, turbo/no-undeclared-env-vars */

const loadLimits = async () => {
  vi.resetModules();
  vi.doMock("@/lib/redis", () => ({
    redis: new Redis({ url: url!, token: token! }),
  }));

  return import("@/lib/api/hosting-limits");
};

const visitor = (ip: string) =>
  new Request("https://docs.example.com/api/hosting-search", {
    headers: { "x-forwarded-for": ip },
  });

afterEach(() => {
  vi.doUnmock("@/lib/redis");
});

describe.skipIf(!url || !token)("hosting visitor limits on redis", () => {
  it("allows 30 requests a minute per visitor, route and hosting", async () => {
    const { limitHostingVisitor } = await loadLimits();
    // unique per run so reruns start from an empty window
    const hostingId = `hosting_${Date.now()}`;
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
