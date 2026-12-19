/**
 * Public API contract: every case in ./cases is replayed against the target
 * named in cutover.json ("legacy" route files, or "orpc" once L2 cuts the
 * operation over), via both mounts (`/api/v1/…` on the app host and `/v1/…`
 * on the api host), and compared with its golden (response and side
 * effects).
 *
 * `bun run test:contract:record` (CONTRACT_RECORD=1, Node 24, local only)
 * rewrites the goldens from the legacy route handlers. Cut-over operations
 * have none left: their goldens stay as recorded and are skipped.
 * CONTRACT_OPS=a,b limits a run to some operations.
 */
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Region } from "@agentset/test-utils/region";

import type { Mount } from "../harness/api";
import type { ContractTarget } from "./record";
import type { Golden, Recording, Target } from "./types";
import { operations } from "./cases";
import cutover from "./cutover.json";
import { stableJson } from "./normalize";
import { overrides } from "./overrides";
import {
  formatGoldens,
  GOLDEN_DIR,
  loadTarget,
  readGolden,
  runCase,
  toApiRequest,
  toGolden,
  writeGolden,
} from "./record";

/* eslint-disable no-restricted-properties, turbo/no-undeclared-env-vars -- test run flags, not app config */
const RECORD = process.env.CONTRACT_RECORD === "1";
const ONLY = process.env.CONTRACT_OPS?.split(",").filter(Boolean);
/* eslint-enable no-restricted-properties, turbo/no-undeclared-env-vars */
const REGIONS: Region[] = ["us", "eu"];
const MOUNTS: Mount[] = ["api", "root"];
const targets = cutover as Record<string, Target>;

if (RECORD) {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 24) {
    throw new Error(
      `Record goldens on Node 24+ (running ${process.versions.node}): Response/Headers details differ across Node majors`,
    );
  }
}

/** Goldens come from the legacy route files; cut-over operations have none. */
const recordable = (op: string) => (targets[op] ?? "legacy") === "legacy";

if (RECORD) {
  // re-recorded operations start empty: no stale goldens survive a rename
  for (const region of REGIONS) {
    for (const { op } of operations) {
      if ((ONLY && !ONLY.includes(op)) || !recordable(op)) continue;
      rmSync(join(GOLDEN_DIR, region, op), { recursive: true, force: true });
    }
  }
}

if (RECORD) afterAll(formatGoldens, 120_000);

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
    for (const target of Object.values(targets)) {
      expect(["legacy", "orpc"]).toContain(target);
    }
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
      expect(override.decision).not.toBe("");
    }
  });

  it.skipIf(RECORD)("only overrides that still change their golden", () => {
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

  it.skipIf(RECORD || ONLY)("has no golden without a case", () => {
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
    const loaded = new Map<Target, ContractTarget>();
    const targetFor = async (target: Target) => {
      let t = loaded.get(target);
      if (!t) {
        t = await loadTarget(target, region);
        loaded.set(target, t);
      }
      return t;
    };

    beforeAll(async () => {
      await targetFor("legacy");
    });
    afterAll(async () => {
      for (const t of loaded.values()) await t.dispose();
    });

    for (const { op, cases } of operations) {
      if (ONLY && !ONLY.includes(op)) continue;
      describe(op, () => {
        for (const testCase of cases) {
          if (testCase.regions && !testCase.regions.includes(region)) continue;

          it.skipIf(RECORD && !recordable(op))(testCase.name, async () => {
            if (RECORD) {
              const legacy = await targetFor("legacy");
              const first = await runCase(legacy, testCase, "api");
              writeGolden(
                toGolden(op, testCase, region, first.request, first.recording),
              );
              // both mounts, and a second run: the golden must be reproducible
              const second = await runCase(legacy, testCase, "root");
              expect(stableJson(second.recording)).toBe(
                stableJson(first.recording),
              );
              return;
            }

            const golden = readGolden(region, op, testCase.name);
            expect(
              golden,
              `no golden for ${region}/${op}/${testCase.name}: run bun run test:contract:record`,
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

            const target = targets[op] ?? "legacy";
            const expected = expectedFor(golden!);
            const implementation = await targetFor(target);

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
