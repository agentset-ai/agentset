import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createSeeder, redisCommand } from "@agentset/test-utils";

import type { LegacyApp } from "../harness/legacy";
import { loadLegacyApp, readJson, resetState } from "../harness/legacy";

const KEYS = {
  three: "agentset_ratelimitthree",
  zero: "agentset_ratelimitzero",
};

const RL_HEADERS = [
  "retry-after",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
];

const rateLimitHeaders = (res: Response) =>
  Object.fromEntries(RL_HEADERS.map((name) => [name, res.headers.get(name)]));

/** Sliding window over Upstash REST (SRH → Redis 7), as deployed. */
describe("API rate limit", () => {
  let app: LegacyApp;
  const listNamespaces = (key: string | undefined) =>
    app.fetch({
      method: "GET",
      path: "/v1/namespace",
      headers: key ? { authorization: `Bearer ${key}` } : {},
    });

  beforeAll(async () => {
    app = await loadLegacyApp("us");
  });
  afterAll(() => app.dispose());

  beforeEach(async () => {
    await resetState();
    const seed = createSeeder();
    await seed.organization({ id: "orgthree", apiRatelimit: 3 });
    await seed.organizationApiKey({
      organizationId: "orgthree",
      key: KEYS.three,
    });
    await seed.organization({ id: "orgzero", apiRatelimit: 0 });
    await seed.organizationApiKey({
      organizationId: "orgzero",
      key: KEYS.zero,
    });
  });

  it("counts down per org and answers 429 past the limit", async () => {
    const start = Date.now();
    const responses = [];
    for (let i = 0; i < 4; i++)
      responses.push(await listNamespaces(KEYS.three));

    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 429]);
    expect(
      responses.map((r) => r.headers.get("x-ratelimit-remaining")),
    ).toEqual(["2", "1", "0", "0"]);
    for (const res of responses) {
      const headers = rateLimitHeaders(res);
      expect(headers["x-ratelimit-limit"]).toBe("3");
      // reset and Retry-After are both the window end in epoch ms
      expect(headers["retry-after"]).toBe(headers["x-ratelimit-reset"]);
      const reset = Number(headers["x-ratelimit-reset"]);
      expect(reset).toBeGreaterThan(start);
      expect(reset).toBeLessThanOrEqual(start + 2 * 60_000);
    }

    const limited = responses[3]!;
    expect(limited.headers.get("content-type")).toBe("application/json");
    expect((await readJson(limited)).error).toEqual({
      code: "rate_limit_exceeded",
      message: "Too many requests.",
      doc_url:
        "https://docs.agentset.ai/api-reference/errors#rate-limit_exceeded",
    });
  });

  it("limits each org on its own", async () => {
    for (let i = 0; i < 3; i++) await listNamespaces(KEYS.three);

    const other = await listNamespaces(KEYS.zero);
    expect(other.status).toBe(429);
    expect(rateLimitHeaders(other)).toMatchObject({
      "x-ratelimit-limit": "0",
      "x-ratelimit-remaining": "0",
    });
  });

  it("sends no rate limit headers when auth fails first", async () => {
    for (const key of [undefined, "agentset_unknownkey"]) {
      const res = await listNamespaces(key);
      expect(res.status).toBe(401);
      expect(rateLimitHeaders(res)).toEqual({
        "retry-after": null,
        "x-ratelimit-limit": null,
        "x-ratelimit-remaining": null,
        "x-ratelimit-reset": null,
      });
    }
  });

  it("keeps the window in Redis under the agentset prefix", async () => {
    await listNamespaces(KEYS.three);

    const keys = await redisCommand<string[]>(["KEYS", "agentset:*"]);
    expect(keys.some((key) => key.startsWith("agentset:orgthree:"))).toBe(true);
  });
});
