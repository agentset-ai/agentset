/**
 * Shrink-only guard for expected-failures.json: fails when the working copy
 * lists a case the base revision did not.
 *
 *   bun e2e/sdk/check-expected-failures.ts <base-ref>
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const FILE = "apps/web/e2e/sdk/expected-failures.json";
const base = process.argv[2];
if (!base) throw new Error("usage: check-expected-failures.ts <base-ref>");

type Entries = Record<string, Record<string, string> | string>;
const ids = (entries: Entries) =>
  Object.entries(entries).flatMap(([sdk, cases]) =>
    typeof cases === "string"
      ? []
      : Object.keys(cases).map((id) => `${sdk}:${id}`),
  );

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
const current = ids(
  JSON.parse(readFileSync(`${root}/${FILE}`, "utf8")) as Entries,
);

let previous: string[];
try {
  previous = ids(
    JSON.parse(
      execFileSync("git", ["show", `${base}:${FILE}`], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    ) as Entries,
  );
} catch {
  console.log(`${FILE} is new at ${base}; nothing to compare`);
  process.exit(0);
}

const added = current.filter((id) => !previous.includes(id));
if (added.length > 0) {
  console.error(
    `expected-failures.json may only shrink; added: ${added.join(", ")}`,
  );
  process.exit(1);
}
console.log(`expected failures: ${current.length} (base ${previous.length})`);
