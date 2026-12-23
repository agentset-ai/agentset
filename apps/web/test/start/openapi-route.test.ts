/**
 * Start's `/openapi.json`: the committed spec, readable from any origin
 * (Vercel served Next's static file with `Access-Control-Allow-Origin: *`).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { importForRegion } from "../helpers/region";

type Handler = (ctx: { request: Request }) => Response | Promise<Response>;

const committedSpec = (region: "us" | "eu") =>
  JSON.stringify(
    JSON.parse(
      readFileSync(
        new URL(`../../../../openapi/${region}.json`, import.meta.url),
        "utf8",
      ),
    ),
  );

interface ServerRoute {
  Route: { options: { server?: { handlers?: unknown } } };
}

const loadHandlers = async (region: "us" | "eu") => {
  const { Route } = await importForRegion<ServerRoute>(
    region,
    () => import("@/routes/openapi[.]json"),
  );
  return Route.options.server?.handlers as Record<
    "GET" | "OPTIONS" | "ANY",
    Handler
  >;
};

const request = (method: string) =>
  new Request("https://api.agentset.ai/openapi.json", { method });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("/openapi.json on Start", () => {
  it.each(["us", "eu"] as const)(
    "serves the committed %s spec to any origin",
    async (region) => {
      const { GET } = await loadHandlers(region);

      const res = await GET({ request: request("GET") });

      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/json");
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      expect(await res.text()).toBe(committedSpec(region));
    },
  );

  it("answers HEAD with GET's headers (Start runs GET for HEAD)", async () => {
    const handlers = await loadHandlers("us");
    expect(handlers).not.toHaveProperty("HEAD");

    const res = await handlers.GET({ request: request("HEAD") });

    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});
