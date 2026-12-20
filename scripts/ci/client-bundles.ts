/**
 * Fails when a browser bundle of apps/web carries server-only database
 * code (L4-03: the client imports enums and types only, never Prisma,
 * Drizzle or the pg driver). Run after a production build:
 *
 *   bun scripts/ci/client-bundles.ts apps/web/.next/static     # Next
 *   bun scripts/ci/client-bundles.ts apps/web/.output/public   # Start
 *
 * Prints file names and markers only, never file contents.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// strings the bundled packages always carry (each is in the server bundles)
const MARKERS = [
  "@prisma/client",
  "PrismaClient",
  "drizzle-orm",
  "pg-protocol",
];
const SCRIPT = /\.(?:c|m)?js$/;

const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path);
    return SCRIPT.test(name) ? [path] : [];
  });

const dirs = process.argv.slice(2);
if (dirs.length === 0) {
  console.error("usage: client-bundles.ts <bundle-dir>...");
  process.exit(2);
}

const problems: string[] = [];
let scanned = 0;
for (const dir of dirs) {
  if (!existsSync(dir)) {
    problems.push(`${dir}: missing (build first)`);
    continue;
  }
  const files = filesUnder(dir);
  if (files.length === 0) problems.push(`${dir}: no scripts`);
  scanned += files.length;
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const found = MARKERS.filter((marker) => text.includes(marker));
    if (found.length > 0) problems.push(`${file}: ${found.join(", ")}`);
  }
}

if (problems.length > 0) {
  console.error(`client-bundles: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`client-bundles: ${scanned} scripts, no server database code`);
