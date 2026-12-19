import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { importForRegion } from "./helpers/region";

/** openapi/<region>.json as the route serializes it (no indentation). */
const committedSpec = (region: "us" | "eu") =>
  JSON.stringify(
    JSON.parse(
      readFileSync(
        new URL(`../../../openapi/${region}.json`, import.meta.url),
        "utf8",
      ),
    ),
  );

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("/openapi.json", () => {
  it.each(["us", "eu"] as const)(
    "serves the committed %s spec",
    async (region) => {
      const { GET } = await importForRegion(
        region,
        () => import("@/app/openapi.json/route"),
      );

      const response = await GET();

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(await response.text()).toBe(committedSpec(region));
    },
  );
});
