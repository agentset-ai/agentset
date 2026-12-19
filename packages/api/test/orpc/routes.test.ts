import { lazy, os } from "@orpc/server";
import { describe, expect, it } from "vitest";

import { restRoutes } from "../../src/orpc/handlers/routes";

describe("restRoutes", () => {
  it("refuses a lazy router section, whose routes it can't list", () => {
    const internal = { ping: os.handler(() => "pong") };

    expect(() =>
      restRoutes({
        internal: lazy(() => Promise.resolve({ default: internal })),
      }),
    ).toThrow("lazy router at internal");
    expect(restRoutes({ internal })).toEqual([]);
  });
});
