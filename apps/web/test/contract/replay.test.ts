/**
 * Public API contract: every case in ./cases is replayed against the oRPC
 * REST mount (cutover.json: every operation "orpc" since L2-07), via both
 * mounts (`/api/v1/…` on the app host and `/v1/…` on the api host), and
 * compared with its golden (response and side effects).
 *
 * The goldens were recorded from the legacy route handlers (Node 24), which
 * the cutover PRs deleted (L2-06, L2-07): they are the frozen baseline.
 * Intentional differences go through overrides.ts with a decision id.
 * CONTRACT_OPS=a,b limits a run to some operations.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Region } from "@agentset/test-utils/region";

import type { Mount } from "../harness/api";
import type { ContractTarget } from "./record";
import type { Golden, Recording } from "./types";
import { operations } from "./cases";
import cutover from "./cutover.json";
import { stableJson } from "./normalize";
import { APPROVED_DECISIONS, overrides } from "./overrides";
import {
  GOLDEN_DIR,
  loadTarget,
  readGolden,
  runCase,
  toApiRequest,
  toGolden,
} from "./record";

/* eslint-disable-next-line no-restricted-properties, turbo/no-undeclared-env-vars -- test run flag, not app config */
const ONLY = process.env.CONTRACT_OPS?.split(",").filter(Boolean);
const REGIONS: Region[] = ["us", "eu"];
const MOUNTS: Mount[] = ["api", "root"];
const targets = cutover as Record<string, string>;

/** Every override of the case, in list order (each carries its decision). */
const overridesFor = (region: Region, op: string, name: string) =>
  overrides.filter(
    (o) => o.case === `${region}/${op}/${name}` || o.case === `${op}/${name}`,
  );

const expectedFor = (golden: Golden): Recording =>
  overridesFor(golden.region, golden.op, golden.case).reduce<Recording>(
    (recording, override) => {
      const patched = override.patch?.(recording) ?? recording;
      return {
        response: override.expected?.response ?? patched.response,
        sideEffects: override.expected?.sideEffects ?? patched.sideEffects,
      };
    },
    structuredClone({
      response: golden.response,
      sideEffects: golden.sideEffects,
    }),
  );

describe("contract definition", () => {
  it("maps every operation to a target", () => {
    expect(Object.keys(targets).sort()).toEqual(
      operations.map((o) => o.op).sort(),
    );
    // no legacy route file is left to replay against
    for (const target of Object.values(targets)) expect(target).toBe("orpc");
  });

  it("has unique case names per operation", () => {
    for (const { op, cases } of operations) {
      const names = cases.map((c) => c.name);
      expect([op, names]).toEqual([op, [...new Set(names)]]);
      for (const name of names)
        expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it("only overrides existing cases", () => {
    for (const override of overrides) {
      const [op, name] = override.case.split("/").slice(-2);
      const found = operations
        .find((o) => o.op === op)
        ?.cases.some((c) => c.name === name);
      expect([override.case, found]).toEqual([override.case, true]);
      expect([override.case, APPROVED_DECISIONS]).toEqual([
        override.case,
        expect.arrayContaining([override.decision]),
      ]);
    }
  });

  it("only overrides that still change their golden", () => {
    for (const override of overrides) {
      const parts = override.case.split("/");
      const [op, name] = parts.slice(-2) as [string, string];
      const regions = parts.length === 3 ? [parts[0] as Region] : REGIONS;
      for (const region of regions) {
        const golden = readGolden(region, op, name);
        if (!golden) continue;
        const recorded = stableJson({
          response: golden.response,
          sideEffects: golden.sideEffects,
        });
        expect(
          [region, override.case, stableJson(expectedFor(golden)) !== recorded],
          "the golden already has the change: drop the override",
        ).toEqual([region, override.case, true]);
      }
    }
  });

  it.skipIf(ONLY)("has no golden without a case", () => {
    for (const region of REGIONS) {
      const dir = join(GOLDEN_DIR, region);
      if (!existsSync(dir)) continue;
      for (const op of readdirSync(dir)) {
        const cases = operations.find((o) => o.op === op)?.cases ?? [];
        for (const file of readdirSync(join(dir, op))) {
          const name = file.replace(/\.json$/, "");
          const testCase = cases.find((c) => c.name === name);
          expect([region, op, name, Boolean(testCase)]).toEqual([
            region,
            op,
            name,
            !testCase?.regions || testCase.regions.includes(region),
          ]);
        }
      }
    }
  });
});

for (const region of REGIONS) {
  describe(`contract ${region}`, () => {
    let implementation: ContractTarget;

    beforeAll(async () => {
      implementation = await loadTarget(region);
    });
    afterAll(() => implementation.dispose());

    for (const { op, cases } of operations) {
      if (ONLY && !ONLY.includes(op)) continue;
      describe(op, () => {
        for (const testCase of cases) {
          if (testCase.regions && !testCase.regions.includes(region)) continue;

          it(testCase.name, async () => {
            const golden = readGolden(region, op, testCase.name);
            expect(
              golden,
              `no golden for ${region}/${op}/${testCase.name}: goldens are frozen since L2-07 (pin new behaviour in integration tests)`,
            ).not.toBeNull();
            // the golden documents the request it was recorded with
            const { request } = toGolden(
              op,
              testCase,
              region,
              toApiRequest(testCase, region),
              { response: golden!.response, sideEffects: {} },
            );
            expect(stableJson(request), "case request vs golden").toBe(
              stableJson(golden!.request),
            );

            const expected = expectedFor(golden!);

            for (const mount of MOUNTS) {
              const run = await runCase(implementation, testCase, mount);
              if (run.recording.response.bodyText !== "") {
                expect(run.contentType, `${mount}: content-type`).toBe(
                  "application/json",
                );
              }
              expect(stableJson(run.recording), `mount ${mount}`).toBe(
                stableJson(expected),
              );
            }
          });
        }
      });
    }
  });
}
