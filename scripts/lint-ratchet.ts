/**
 * Fails when eslint-suppressions.json suppresses more lint errors than on the
 * base ref, in total or for any single rule. `bun lint` already fails on new
 * unsuppressed errors and on stale suppressions; this stops the baseline from
 * being regenerated upwards (`bun lint --suppress-all`).
 *
 * Usage: bun scripts/lint-ratchet.ts [base-ref]
 * Base ref: argument, else $LINT_RATCHET_BASE, else origin/main, else main.
 * The comparison uses the merge base of HEAD and the base ref when available.
 * On a push to main, pass the previous commit (e.g. LINT_RATCHET_BASE=HEAD~1).
 */

const SUPPRESSIONS_FILE = "eslint-suppressions.json";

type Suppressions = Record<string, Record<string, { count: number }>>;

interface Totals {
  total: number;
  byRule: Map<string, number>;
}

const git = (...args: string[]) => {
  const result = Bun.spawnSync(["git", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    ok: result.exitCode === 0,
    stdout: result.stdout.toString().trim(),
  };
};

const refExists = (ref: string) =>
  git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`).ok;

const resolveBase = (): string => {
  const explicit = process.argv[2] ?? process.env.LINT_RATCHET_BASE;
  const candidates = explicit ? [explicit] : ["origin/main", "main"];
  const ref = candidates.find(refExists);
  if (!ref) {
    console.error(
      `lint-ratchet: base ref not found (tried ${candidates.join(", ")}). Fetch it or pass one.`,
    );
    process.exit(1);
  }
  const mergeBase = git("merge-base", "HEAD", ref);
  return mergeBase.ok && mergeBase.stdout ? mergeBase.stdout : ref;
};

const totals = (suppressions: Suppressions): Totals => {
  const byRule = new Map<string, number>();
  let total = 0;
  for (const rules of Object.values(suppressions)) {
    for (const [rule, { count }] of Object.entries(rules)) {
      byRule.set(rule, (byRule.get(rule) ?? 0) + count);
      total += count;
    }
  }
  return { total, byRule };
};

const currentFile = Bun.file(SUPPRESSIONS_FILE);
const current = totals(
  (await currentFile.exists())
    ? ((await currentFile.json()) as Suppressions)
    : {},
);

const base = resolveBase();
const baseShow = git("show", `${base}:${SUPPRESSIONS_FILE}`);
if (!baseShow.ok) {
  console.log(
    `lint-ratchet: ${SUPPRESSIONS_FILE} not on ${base.slice(0, 12)}; ${current.total} suppressed, nothing to compare.`,
  );
  process.exit(0);
}
const previous = totals(JSON.parse(baseShow.stdout) as Suppressions);

const grown = [...current.byRule]
  .map(([rule, count]) => ({
    rule,
    count,
    before: previous.byRule.get(rule) ?? 0,
  }))
  .filter(({ count, before }) => count > before);

const delta = current.total - previous.total;
console.log(
  `lint-ratchet: ${current.total} suppressed (base ${base.slice(0, 12)}: ${previous.total}, ${delta >= 0 ? "+" : ""}${delta}).`,
);

if (delta > 0 || grown.length > 0) {
  for (const { rule, count, before } of grown) {
    console.error(`  ${rule}: ${before} -> ${count}`);
  }
  console.error(
    "lint-ratchet: suppressions grew. Fix the new errors instead of suppressing them.",
  );
  process.exit(1);
}
