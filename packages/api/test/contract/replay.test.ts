/**
 * Public API contract: every case in ./cases is replayed against the oRPC
 * REST mount (every operation since L2-07), via both mounts (`/api/v1/…` on
 * the app host and `/v1/…` on the api host), and compared with its golden
 * (response and side effects).
 *
 * The goldens were recorded from the legacy route handlers (Node 24), which
 * the cutover PRs deleted (L2-06, L2-07): they are the frozen baseline.
 * Intentional differences go through overrides.ts with a decision id.
 * Database columns dropped since (record.ts DROPPED_COLUMNS) are left out of
 * the golden's db side effects.
 * CONTRACT_OPS=a,b limits a run to some operations.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Region } from "@agentset/test-utils/region";
import { getTestPool } from "@agentset/test-utils";

import type { Mount } from "./harness";
import type { ContractTarget } from "./record";
import type { Golden, Recording } from "./types";
import { operations } from "./cases";
import { stableJson } from "./normalize";
import { APPROVED_DECISIONS, overrides } from "./overrides";
import {
  DROPPED_COLUMNS,
  GOLDEN_DIR,
  loadTarget,
  readGolden,
  runCase,
  toApiRequest,
  toGolden,
  withoutDroppedColumns,
} from "./record";

/* eslint-disable-next-line no-restricted-properties, turbo/no-undeclared-env-vars -- test run flag, not app config */
const ONLY = process.env.CONTRACT_OPS?.split(",").filter(Boolean);
const REGIONS: Region[] = ["us", "eu"];
const MOUNTS: Mount[] = ["api", "root"];

/** Every override of the case, in list order (each carries its decision). */
const overridesFor = (region: Region, op: string, name: string) =>
  overrides.filter(
    (o) => o.case === `${region}/${op}/${name}` || o.case === `${op}/${name}`,
  );

/** The golden as the current tables record it, before any override. */
const recordedFor = (golden: Golden): Recording =>
  withoutDroppedColumns(
    structuredClone({
      response: golden.response,
      sideEffects: golden.sideEffects,
    }),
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
    recordedFor(golden),
  );

const allGoldens = () =>
  REGIONS.flatMap((region) => {
    const dir = join(GOLDEN_DIR, region);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).flatMap((op) =>
      readdirSync(join(dir, op)).map((file) =>
        readGolden(region, op, file.replace(/\.json$/, ""))!,
      ),
    );
  });

describe("contract definition", () => {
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
        const recorded = stableJson(recordedFor(golden));
        expect(
          [region, override.case, stableJson(expectedFor(golden)) !== recorded],
          "the golden already has the change: drop the override",
        ).toEqual([region, override.case, true]);
      }
    }
  });

  it("leaves out only dropped columns: gone from the tables, in some golden", async () => {
    const goldens = allGoldens();
    for (const { table, column } of DROPPED_COLUMNS) {
      const { rowCount } = await getTestPool().query(
        `SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
        [table, column],
      );
      expect(
        [table, column, rowCount],
        "the column exists: remove it from DROPPED_COLUMNS",
      ).toEqual([table, column, 0]);

      const recorded = goldens.some((golden) => {
        const db = golden.sideEffects.db as
          | {
              created: { table: string; row: object }[];
              updated: { table: string; changes: object }[];
            }
          | undefined;
        if (!db) return false;
        return (
          db.created.some((c) => c.table === table && column in c.row) ||
          db.updated.some((u) => u.table === table && column in u.changes)
        );
      });
      expect(
        [table, column, recorded],
        "no golden has the column: remove it from DROPPED_COLUMNS",
      ).toEqual([table, column, true]);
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
