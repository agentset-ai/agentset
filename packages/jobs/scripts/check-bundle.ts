// `bun run bundle:check`: bundles the tasks the way `trigger deploy` does,
// with `trigger build` (no login, no Trigger.dev API call, no deploy), and
// fails when the build fails or when pg is bundled instead of installed in
// the image (`build.external` in trigger.config.ts).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = join(
  import.meta.dirname,
  "../../../node_modules/trigger.dev/dist/esm/index.js",
);
const output = mkdtempSync(join(tmpdir(), "jobs-bundle-"));

try {
  const build = spawnSync(
    "node",
    [
      cli,
      "build",
      "--skip-index",
      "--plain",
      // trigger.config.ts reads TRIGGER_PROJECT_ID; any ref works offline
      "--project-ref",
      "proj_bundlecheck",
      "--output",
      output,
    ],
    {
      cwd: join(import.meta.dirname, ".."),
      stdio: "inherit",
      env: { ...process.env, TRIGGER_TELEMETRY_DISABLED: "1" },
    },
  );
  if (build.status !== 0) {
    console.error("bundle:check: trigger build failed");
    process.exit(1);
  }

  const manifest = JSON.parse(
    readFileSync(join(output, "build.json"), "utf8"),
  ) as { externals?: { name: string; version: string }[] };
  const externals = (manifest.externals ?? []).map(({ name }) => name);

  if (!externals.includes("pg")) {
    console.error("bundle:check failed: pg is bundled, not external");
    process.exit(1);
  }
  console.log(`bundle:check: externals: ${externals.join(", ")}`);
} finally {
  rmSync(output, { recursive: true, force: true });
}
