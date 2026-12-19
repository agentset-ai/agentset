/**
 * Points every navigation consumer in apps/web/src at the navigation adapter
 * (`@/lib/navigation`) instead of `next/link`, `next/navigation` and
 * `@bprogress/next`.
 *
 *   bun scripts/codemod-nav.ts            rewrite, format
 *   bun scripts/codemod-nav.ts --dry-run  list what would change
 *
 * Re-runnable: it only touches imports of the Next modules, so a second run
 * is a no-op and a run after a rebase converts whatever new imports arrived.
 *
 * Skipped: src/lib/navigation (the adapter itself) and server components in
 * src/app (route files without "use client"), which keep `redirect` /
 * `notFound` from next/navigation because the adapter is a client module.
 * An import the adapter has no name for fails the run.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = "apps/web/src";
const dryRun = process.argv.includes("--dry-run");

const ADAPTER = "@/lib/navigation";
const PROGRESS = "@/lib/navigation/progress";

type Target = { module: string; name: string };

/** source module → imported name ("default" for default imports) → target */
const MAP: Record<string, Record<string, Target>> = {
  "next/link": {
    default: { module: ADAPTER, name: "Link" },
  },
  "next/navigation": Object.fromEntries(
    [
      "notFound",
      "redirect",
      "useParams",
      "usePathname",
      "useRouter",
      "useSearchParams",
      "useSelectedLayoutSegment",
    ].map((name) => [name, { module: ADAPTER, name }]),
  ),
  "@bprogress/next/app": {
    useRouter: { module: ADAPTER, name: "useRouter" },
    ProgressProvider: { module: PROGRESS, name: "NavigationProgressProvider" },
  },
  "@bprogress/next": {
    useRouter: { module: ADAPTER, name: "useRouter" },
  },
};

const SKIP_DIRS = [`${src}/lib/navigation`];

const IMPORT =
  /^import\s+(type\s+)?([^;"']*?)\s+from\s+(["'])([^"']+)\3;?[ \t]*(?:\r?\n)?/gm;

type Specifier = { name: string; local: string; type: boolean };

const parseClause = (clause: string, file: string, from: string) => {
  const specifiers: Specifier[] = [];
  let rest = clause.trim();
  const named = /\{([\s\S]*)\}/.exec(rest);
  if (named) {
    for (const part of named[1]!.split(",")) {
      const text = part.trim();
      if (!text) continue;
      const m = /^(type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(text);
      if (!m) throw new Error(`${file}: cannot parse "${text}" from ${from}`);
      specifiers.push({ name: m[2]!, local: m[3] ?? m[2]!, type: !!m[1] });
    }
    rest = rest.replace(named[0], "").replace(/,\s*$/, "").trim();
  }
  if (rest.startsWith("*")) {
    throw new Error(`${file}: namespace import of ${from} is not supported`);
  }
  if (rest) {
    specifiers.push({
      name: "default",
      local: rest.replace(/,$/, "").trim(),
      type: false,
    });
  }
  return specifiers;
};

const render = (module: string, specifiers: Specifier[], type: boolean) => {
  const names = specifiers
    .map((s) =>
      [
        s.type && !type ? "type " : "",
        s.name === s.local ? s.name : `${s.name} as ${s.local}`,
      ].join(""),
    )
    .sort((a, b) => a.localeCompare(b));
  return `import ${type ? "type " : ""}{ ${names.join(", ")} } from "${module}";\n`;
};

const convert = (file: string, code: string): string | undefined => {
  const removed: { start: number; end: number }[] = [];
  /** target module → { value specifiers, type-only specifiers } */
  const added = new Map<string, { value: Specifier[]; type: Specifier[] }>();
  const bucket = (module: string) => {
    if (!added.has(module)) added.set(module, { value: [], type: [] });
    return added.get(module)!;
  };

  for (const match of code.matchAll(IMPORT)) {
    const [whole, typeOnly, clause, , from] = match;
    const map = MAP[from!];
    const existingTarget = from === ADAPTER || from === PROGRESS;
    if (!map && !existingTarget) continue;

    const specifiers = parseClause(clause!, file, from!);
    if (existingTarget) {
      if (typeOnly) bucket(from!).type.push(...specifiers);
      else bucket(from!).value.push(...specifiers);
      removed.push({ start: match.index, end: match.index + whole.length });
      continue;
    }
    for (const s of specifiers) {
      const target = map![s.name];
      if (!target) {
        throw new Error(
          `${file}: no adapter export for ${s.name} from ${from}`,
        );
      }
      const spec = { name: target.name, local: s.local, type: s.type };
      if (typeOnly) bucket(target.module).type.push(spec);
      else bucket(target.module).value.push(spec);
    }
    removed.push({ start: match.index, end: match.index + whole.length });
  }

  const touchesNext = [...code.matchAll(IMPORT)].some(([, , , , from]) =>
    Boolean(MAP[from!]),
  );
  if (!touchesNext) return undefined;

  const dedupe = (list: Specifier[]) => [
    ...new Map(list.map((s) => [`${s.name}:${s.local}:${s.type}`, s])).values(),
  ];
  const statements = [...added]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([module, { value, type }]) => [
      ...(value.length > 0 ? [render(module, dedupe(value), false)] : []),
      ...(type.length > 0 ? [render(module, dedupe(type), true)] : []),
    ])
    .join("");

  let out = "";
  let cursor = 0;
  removed.forEach(({ start, end }, i) => {
    out += code.slice(cursor, start);
    if (i === 0) out += statements;
    cursor = end;
  });
  return out + code.slice(cursor);
};

const walk = (dir: string, out: string[] = []): string[] => {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (SKIP_DIRS.some((skip) => path === skip || path.startsWith(`${skip}/`)))
      continue;
    if (entry.isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path);
  }
  return out;
};

const isServerRouteFile = (file: string, code: string) =>
  file.startsWith(`${src}/app/`) && !/^\s*["']use client["']/.test(code);

const changed: string[] = [];
const errors: string[] = [];

for (const file of walk(src)) {
  const code = readFileSync(join(root, file), "utf8");
  if (isServerRouteFile(file, code)) continue;
  try {
    const next = convert(file, code);
    if (next === undefined || next === code) continue;
    changed.push(file);
    if (!dryRun) writeFileSync(join(root, file), next);
  } catch (error) {
    errors.push((error as Error).message);
  }
}

if (errors.length > 0) {
  console.error(`codemod-nav: ${errors.length} problem(s)`);
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}

console.log(
  `codemod-nav: ${changed.length} file(s) ${dryRun ? "to convert" : "converted"}`,
);
for (const file of changed) console.log(`  ${file}`);

if (!dryRun && changed.length > 0) {
  const fmt = spawnSync("bun", ["fmt", ...changed], {
    cwd: root,
    stdio: "inherit",
  });
  if (fmt.status !== 0) process.exit(fmt.status ?? 1);
}
