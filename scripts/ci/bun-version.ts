/**
 * Fails when the Bun that Vercel builds apps/web with differs from the
 * repo's (root package.json packageManager, which CI's setup-bun reads).
 * Vercel's own Bun is older (it rewrites bun.lock in its format), so
 * apps/web/vercel.json runs `bunx bun@<version>` for install and build.
 *
 *   bun scripts/ci/bun-version.ts
 */

const root = new URL("../../", import.meta.url);

const { packageManager } = (await Bun.file(
  new URL("package.json", root),
).json()) as { packageManager?: string };
const expected = /^bun@(\d+\.\d+\.\d+)$/.exec(packageManager ?? "")?.[1];
if (!expected) {
  console.error(
    `package.json packageManager is not bun@x.y.z: ${packageManager}`,
  );
  process.exit(1);
}

const vercel = (await Bun.file(
  new URL("apps/web/vercel.json", root),
).json()) as Record<string, unknown>;

const problems: string[] = [];
for (const key of ["installCommand", "buildCommand"]) {
  const command = vercel[key];
  const versions =
    typeof command === "string"
      ? [...command.matchAll(/\bbunx bun@(\S+)/g)].map((match) => match[1])
      : [];

  if (versions.length === 0) {
    problems.push(`apps/web/vercel.json ${key}: no bunx bun@${expected}`);
  }
  for (const version of versions) {
    if (version === expected) {
      console.log(`apps/web/vercel.json ${key}: bun@${version}`);
    } else {
      problems.push(
        `apps/web/vercel.json ${key}: bun@${version}, packageManager has bun@${expected}`,
      );
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
