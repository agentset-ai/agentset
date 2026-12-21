// `bun run bundle:check`: bundles the tasks the way `trigger deploy` does,
// with `trigger build` (no login, no Trigger.dev API call, no deploy), and
// fails when Prisma is in the bundle or its externals (the tasks reach
// Postgres through Drizzle only since L4-06) or when pg is bundled instead
// of installed in the image (`build.external` in trigger.config.ts).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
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

  const problems = externals
    .filter((name) => name === "prisma" || name.startsWith("@prisma/"))
    .map((name) => `external ${name}`);
  for (const file of readdirSync(output, {
    recursive: true,
    encoding: "utf8",
  })) {
    if (!/\.[cm]?js$/.test(file)) continue;
    if (readFileSync(join(output, file), "utf8").includes("@prisma/")) {
      problems.push(`${file} imports @prisma/*`);
    }
  }
  if (!externals.includes("pg")) {
    problems.push("pg is bundled, not external");
  }

  if (problems.length > 0) {
    console.error(`bundle:check failed:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  console.log(
    `bundle:check: no Prisma in the jobs bundle; externals: ${externals.join(", ")}`,
  );
} finally {
  rmSync(output, { recursive: true, force: true });
}
