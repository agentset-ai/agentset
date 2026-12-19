/**
 * Python SDK compat: `agentset==0.7.1` (uv-locked in e2e/sdk/py) against
 * both public API mounts. Each mount gets a fresh org; pytest does the
 * calls (e2e/sdk/py/test_sdk.py) and strict-xfails the "py" entries of
 * expected-failures.json.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { SDK_BASE_URLS } from "../support/config";
import { childEnv, webRoot } from "../support/env";
import { expect, test } from "../support/fixtures";
import { getPool } from "../support/world";
import { sdkWorld } from "./support";

const PROJECT = join(webRoot, "e2e/sdk/py");

const MOUNTS = [
  { name: "api host", baseUrl: SDK_BASE_URLS.apiHost },
  { name: "app host /api", baseUrl: SDK_BASE_URLS.appHost },
] as const;

for (const mount of MOUNTS) {
  // eslint-disable-next-line no-empty-pattern -- playwright needs the destructuring
  test(`agentset==0.7.1 via ${mount.name} @api`, async ({}, testInfo) => {
    test.setTimeout(180_000);
    const world = await sdkWorld(getPool());
    const result = spawnSync(
      "uv",
      ["run", "--project", PROJECT, "--frozen", "pytest", "-q", PROJECT],
      {
        cwd: PROJECT,
        encoding: "utf8",
        env: childEnv({
          E2E_SDK_BASE_URL: mount.baseUrl,
          E2E_SDK_WORLD: JSON.stringify(world),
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
    console.log(`[py ${mount.name}] ${summary}`);
    expect(result.status, output).toBe(0);
  });
}
