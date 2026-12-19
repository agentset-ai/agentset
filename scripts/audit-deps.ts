/**
 * Dependency audit gate for CI.
 *
 *   bun scripts/audit-deps.ts
 *
 * Runs `bun audit` on bun.lock and fails on any high or critical advisory
 * that .github/audit-ignore.txt does not list, and on list entries past
 * their expiry date. Entries that no longer match an advisory are reported
 * so the list only shrinks.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

type Advisory = {
  url: string;
  title: string;
  severity: string;
  vulnerable_versions: string;
};

type IgnoreEntry = { expires: string; pkg: string; line: number };

const FAILING_SEVERITIES = new Set(["high", "critical"]);
const ENTRY = /^(GHSA(?:-[0-9a-z]{4}){3})\s+(\d{4}-\d{2}-\d{2})\s+(\S+)$/;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ignoreFile = ".github/audit-ignore.txt";

const readIgnoreList = () => {
  const entries = new Map<string, IgnoreEntry>();
  const errors: string[] = [];
  const lines = readFileSync(join(root, ignoreFile), "utf8").split("\n");

  lines.forEach((raw, index) => {
    const text = raw.replace(/#.*/, "").trim();
    if (!text) return;
    const match = ENTRY.exec(text);
    if (!match) {
      errors.push(
        `${ignoreFile}:${index + 1}: expected "<GHSA id> <YYYY-MM-DD> <package>"`,
      );
      return;
    }
    const [, id = "", expires = "", pkg = ""] = match;
    if (entries.has(id)) {
      errors.push(`${ignoreFile}:${index + 1}: ${id} is listed twice`);
    }
    entries.set(id, { expires, pkg, line: index + 1 });
  });

  return { entries, errors };
};

const runAudit = (): Record<string, Advisory[]> => {
  const result = spawnSync(process.execPath, ["audit", "--json"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  // bun audit exits 1 when it finds advisories; only bad output is an error.
  try {
    return JSON.parse(result.stdout) as Record<string, Advisory[]>;
  } catch {
    console.error(result.stderr || result.stdout);
    throw new Error(`bun audit failed (exit ${result.status})`);
  }
};

const main = () => {
  if (!process.versions.bun) {
    throw new Error("run with bun: bun scripts/audit-deps.ts");
  }

  const { entries, errors } = readIgnoreList();
  const today = new Date().toISOString().slice(0, 10);
  const seen = new Set<string>();
  const failures = [...errors];

  for (const [pkg, advisories] of Object.entries(runAudit())) {
    for (const advisory of advisories) {
      if (!FAILING_SEVERITIES.has(advisory.severity)) continue;
      const id = advisory.url.split("/").pop() ?? advisory.url;
      seen.add(id);
      if (entries.has(id)) continue;
      failures.push(
        `${pkg} ${advisory.vulnerable_versions}: ${advisory.severity} ${id} ${advisory.title} (${advisory.url})`,
      );
    }
  }

  let ignored = 0;
  for (const [id, entry] of entries) {
    if (!seen.has(id)) {
      console.log(
        `${ignoreFile}:${entry.line}: ${id} (${entry.pkg}) no longer applies, remove it`,
      );
    } else if (entry.expires < today) {
      failures.push(
        `${ignoreFile}:${entry.line}: ${id} (${entry.pkg}) expired on ${entry.expires}: upgrade ${entry.pkg} or renew the date`,
      );
    } else {
      ignored++;
    }
  }

  console.log(
    `${seen.size} high/critical advisories, ${ignored} ignored until their expiry, ${failures.length} failing`,
  );
  if (failures.length > 0) {
    for (const failure of failures) console.error(`  ${failure}`);
    console.error(
      "\nUpgrade the dependency (bun audit fix), or add the advisory to .github/audit-ignore.txt with an expiry date.",
    );
    process.exit(1);
  }
};

main();
