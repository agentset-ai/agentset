/**
 * G-authz over the app router: a row per procedure, every principal gets
 * the expected outcome and no secret, and no procedure's key path is a REST
 * route (L2-05; rows P1–P8 from L2-06, P9–P25 with L2-07).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadAuthz, mountRouter } from "./harness";
import { matrixFailures, restKeyPathFailures, rowFailures } from "./matrix";
import { rows } from "./rows";
import { seedWorld } from "./world";

for (const region of ["us", "eu"] as const) {
  describe(`G-authz (${region})`, () => {
    let app: Awaited<ReturnType<typeof loadAuthz>>;
    let mounted: ReturnType<typeof mountRouter>;

    beforeAll(async () => {
      app = await loadAuthz(region);
      mounted = mountRouter(app.modules, app.modules.router);
    });
    afterAll(() => app.dispose());

    it("has a row for every procedure and a procedure for every row", () => {
      expect(rowFailures(mounted.procedures, rows)).toEqual([]);
    });

    it("gives every principal the expected outcome and no secret", async () => {
      const failures = await matrixFailures({
        procedures: mounted.procedures,
        rows,
        call: mounted.call,
        reset: () => seedWorld(region),
        region,
      });
      expect(failures).toEqual([]);
    });

    it("serves no procedure's key path on the REST mount", async () => {
      expect(
        await restKeyPathFailures(mounted.handleRest, mounted.procedures),
      ).toEqual([]);
    });
  });
}
