/**
 * Python SDK compat: each released SDK lane (uv-locked: `agentset==0.7.1` in
 * e2e/sdk/py, `agentset==0.8.0` in e2e/sdk/py-0.8.0) against both public API
 * mounts. Each run gets a fresh org; pytest runs the same cases
 * (e2e/sdk/py/test_sdk.py) in the lane's environment and strict-xfails the
 * lane's entries of expected-failures.json.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { SDK_BASE_URLS } from "../support/config";
import { childEnv, webRoot } from "../support/env";
import { expect, test } from "../support/fixtures";
import { getPool } from "../support/world";
import { sdkWorld } from "./support";

const TESTS = join(webRoot, "e2e/sdk/py");

const LANES = [
  { version: "0.7.1", project: TESTS, expected: "py" },
  {
    version: "0.8.0",
    project: join(webRoot, "e2e/sdk/py-0.8.0"),
    expected: "py-0.8.0",
  },
] as const;

const MOUNTS = [
  { name: "api host", baseUrl: SDK_BASE_URLS.apiHost },
  { name: "app host /api", baseUrl: SDK_BASE_URLS.appHost },
] as const;

for (const lane of LANES) {
  for (const mount of MOUNTS) {
    // eslint-disable-next-line no-empty-pattern -- playwright needs the destructuring
    test(`agentset==${lane.version} via ${mount.name} @api`, async ({}, testInfo) => {
      test.setTimeout(180_000);
      const world = await sdkWorld(getPool());
      const result = spawnSync(
        "uv",
        ["run", "--project", lane.project, "--frozen", "pytest", "-q", TESTS],
        {
          cwd: TESTS,
          encoding: "utf8",
          env: childEnv({
            E2E_SDK_BASE_URL: mount.baseUrl,
            E2E_SDK_WORLD: JSON.stringify(world),
            E2E_SDK_PY_VERSION: lane.version,
            E2E_SDK_EXPECTED: lane.expected,
          }),
          timeout: 170_000,
        },
      );
      if (result.error) throw result.error;
      const output = `${result.stdout}\n${result.stderr}`;
      await testInfo.attach("pytest", {
        body: output,
        contentType: "text/plain",
      });
      const summary = result.stdout.trim().split("\n").pop() ?? "";
      console.log(`[py ${lane.version} ${mount.name}] ${summary}`);
      expect(result.status, output).toBe(0);
    });
  }
}
