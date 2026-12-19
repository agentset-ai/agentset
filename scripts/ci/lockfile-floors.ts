/**
 * Fails when bun.lock resolves a package below its version floor (every
 * copy, nested ones included). A floor is a minimum the app relies on;
 * raise it, never lower it.
 *
 *   bun scripts/ci/lockfile-floors.ts [lockfile]   # default: bun.lock
 */

const FLOORS: Record<string, string> = {
  // the TanStack Start server runtime of apps/web (L3-04)
  "@tanstack/start-server-core": "1.169.39",
};

interface Lockfile {
  packages: Record<string, [string, ...unknown[]]>;
}

const path = process.argv[2] ?? new URL("../../bun.lock", import.meta.url);
const lockfile = Bun.JSONC.parse(await Bun.file(path).text()) as Lockfile;

const problems: string[] = [];

for (const [name, floor] of Object.entries(FLOORS)) {
  const versions = Object.entries(lockfile.packages)
    .filter(([key]) => key === name || key.endsWith(`/${name}`))
    .map(([key, [spec]]) => ({ key, version: spec.slice(name.length + 1) }));

  if (versions.length === 0) {
    problems.push(`${name}: not in bun.lock (floor ${floor})`);
  }
  for (const { key, version } of versions) {
    if (Bun.semver.order(version, floor) < 0) {
      problems.push(`${key}: ${version} is below the floor ${floor}`);
    } else {
      console.log(`${key}: ${version} (floor ${floor})`);
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
