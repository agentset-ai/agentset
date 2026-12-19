/**
 * Generates the public OpenAPI spec of each deployment region.
 *
 *   bun scripts/openapi-gen.ts          write openapi/us.json and openapi/eu.json
 *   bun scripts/openapi-gen.ts --check  exit 1 if a committed spec is out of date
 *
 * The schemas read NEXT_PUBLIC_DEPLOYMENT_REGION when their modules load, so
 * each region renders in its own bun process. That process skips .env files
 * and gets a fixed environment, so local config never leaks into the output.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REGIONS = ["us", "eu"] as const;
type Region = (typeof REGIONS)[number];

const scriptPath = fileURLToPath(import.meta.url);
const root = join(dirname(scriptPath), "..");
const specPath = (region: Region) => join(root, "openapi", `${region}.json`);

// The env modules validate on import. CI and SKIP_ENV_VALIDATION switch that
// off where the module allows it; the placeholders cover the modules that
// always validate. None of these values reach the spec.
const renderEnv = (region: Region): Record<string, string> => {
  const inherited = Object.fromEntries(
    (["PATH", "HOME", "TMPDIR"] as const).flatMap((name) => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
  return {
    ...inherited,
    NEXT_PUBLIC_DEPLOYMENT_REGION: region,
    CI: "1",
    SKIP_ENV_VALIDATION: "1",
    RESEND_API_KEY: "openapi-gen",
    STRIPE_API_KEY: "openapi-gen",
  };
};

const render = async () => {
  const { createOpenApiDocument } =
    await import("../packages/api-contract/src/openapi");
  // 2-space indent, no trailing newline: the format of the committed specs.
  process.stdout.write(JSON.stringify(createOpenApiDocument(), null, 2));
};

const generate = (region: Region): string => {
  const result = spawnSync(
    process.execPath,
    ["--no-env-file", scriptPath, "--render"],
    {
      cwd: root,
      env: renderEnv(region),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `rendering the ${region} spec exited with ${result.status}`,
    );
  }
  return result.stdout;
};

const summary = (spec: string) => {
  const { paths } = JSON.parse(spec) as { paths: Record<string, object> };
  const operations = Object.values(paths).flatMap((item) =>
    Object.keys(item).filter((key) =>
      ["get", "put", "post", "delete", "patch", "head", "options"].includes(
        key,
      ),
    ),
  );
  return `${Object.keys(paths).length} paths, ${operations.length} operations`;
};

const firstDifference = (expected: string, actual: string) => {
  const a = expected.split("\n");
  const b = actual.split("\n");
  const line = a.findIndex((text, i) => text !== b[i]);
  const index = line === -1 ? a.length : line;
  return [
    `  first difference at line ${index + 1}:`,
    `  - committed: ${b[index] ?? "<end of file>"}`,
    `  + generated: ${a[index] ?? "<end of file>"}`,
  ].join("\n");
};

const main = () => {
  if (!process.versions.bun) {
    throw new Error("run with bun: bun scripts/openapi-gen.ts");
  }
  const check = process.argv.includes("--check");
  let stale = false;

  for (const region of REGIONS) {
    const spec = generate(region);
    const file = specPath(region);
    const name = relative(root, file);

    if (!check) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, spec);
      console.log(`wrote ${name} (${summary(spec)})`);
      continue;
    }

    const committed = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (committed === spec) {
      console.log(`${name} is up to date (${summary(spec)})`);
    } else {
      stale = true;
      console.error(`${name} is out of date`);
      console.error(firstDifference(spec, committed));
    }
  }

  if (stale) {
    console.error(
      "\nRun `bun run openapi:gen` and commit openapi/. A breaking change also needs a decision id and an .oasdiff.yaml entry.",
    );
    process.exit(1);
  }
};

if (process.argv.includes("--render")) {
  await render();
} else {
  main();
}
