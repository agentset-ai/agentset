/**
 * Moves the non-route modules colocated under apps/web/src/app (outside
 * app/api) to apps/web/src/features/<feature>/{components,hooks,lib} and
 * rewrites every import of them, so route files stay thin and a non-Next
 * router can reuse the same modules.
 *
 *   bun scripts/move-colocated.ts            move, rewrite, format
 *   bun scripts/move-colocated.ts --dry-run  print the plan, write nothing
 *
 * Re-runnable: entries already moved are skipped, and imports are resolved
 * against the files on disk, so a second run (or a run after a rebase onto a
 * branch that still imports the old paths) only rewrites what is left.
 *
 * MOVES relocates a module. EXTRACTS relocates the body of a client page or
 * layout and leaves a one-line re-export behind, because the route file
 * itself has to stay where Next expects it.
 *
 * Besides imports under apps/web/{src,test,e2e}, the script renames the
 * moved paths in eslint-suppressions.json and in internal-docs/.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const web = "apps/web";
const src = `${web}/src`;
const dryRun = process.argv.includes("--dry-run");

const DASH = "app/app.agentset.ai/(dashboard)";
const ORG = `${DASH}/[slug]`;
const NS = `${ORG}/[namespaceSlug]`;
const HOSTED = "app/[hostingId]";

/** src-relative `from` → src-relative `to` */
const MOVES: [string, string][] = [
  // auth
  [
    "app/app.agentset.ai/login/login-form.tsx",
    "features/auth/components/login-form.tsx",
  ],

  // hosted site (custom domains, /a/<slug>)
  [
    `${HOSTED}/(defaultLayout)/header.tsx`,
    "features/hosting-site/components/header.tsx",
  ],
  [
    `${HOSTED}/(defaultLayout)/public-hosting.ts`,
    "features/hosting-site/lib/public-hosting.ts",
  ],
  [
    `${HOSTED}/(defaultLayout)/search/use-search.ts`,
    "features/hosting-site/hooks/use-search.ts",
  ],
  [
    `${HOSTED}/login/login-form.tsx`,
    "features/hosting-site/components/login-form.tsx",
  ],

  // organizations
  [
    "app/app.agentset.ai/create-organization/create-org-form.tsx",
    "features/organizations/components/create-org-form.tsx",
  ],
  [
    `${ORG}/settings/page.client.tsx`,
    "features/organizations/components/org-settings-page.tsx",
  ],
  [
    `${ORG}/settings/danger/delete-org-button.tsx`,
    "features/organizations/components/delete-org-button.tsx",
  ],

  // invitations
  [
    "app/app.agentset.ai/invitation/[id]/invitation-card.tsx",
    "features/invitations/components/invitation-card.tsx",
  ],
  [
    "app/app.agentset.ai/invitation/[id]/invitation-status.tsx",
    "features/invitations/components/invitation-status.tsx",
  ],

  // profile
  [
    `${DASH}/profile/page.client.tsx`,
    "features/profile/components/profile-page.tsx",
  ],
  [
    `${DASH}/profile/security/page.client.tsx`,
    "features/profile/components/security-page.tsx",
  ],

  // namespaces
  [
    `${ORG}/page.client.tsx`,
    "features/namespaces/components/namespaces-page.tsx",
  ],
  [
    `${ORG}/namespaces-empty-state.tsx`,
    "features/namespaces/components/namespaces-empty-state.tsx",
  ],
  [
    `${NS}/page.client.tsx`,
    "features/namespaces/components/namespace-page.tsx",
  ],
  [
    `${NS}/settings/danger/delete-namespace-button.tsx`,
    "features/namespaces/components/delete-namespace-button.tsx",
  ],

  // team
  [`${ORG}/team/page.client.tsx`, "features/team/components/team-page.tsx"],
  [
    `${ORG}/team/invite-dialog.tsx`,
    "features/team/components/invite-dialog.tsx",
  ],
  [`${ORG}/team/member-card.tsx`, "features/team/components/member-card.tsx"],
  [
    `${ORG}/team/remove-member.tsx`,
    "features/team/components/remove-member.tsx",
  ],
  [
    `${ORG}/team/revoke-invitation.tsx`,
    "features/team/components/revoke-invitation.tsx",
  ],
  [
    `${ORG}/team/role-selector.tsx`,
    "features/team/components/role-selector.tsx",
  ],

  // api keys
  [
    `${ORG}/settings/api-keys/page.client.tsx`,
    "features/api-keys/components/api-keys-page.tsx",
  ],
  [
    `${ORG}/settings/api-keys/actions.tsx`,
    "features/api-keys/components/actions.tsx",
  ],
  [
    `${ORG}/settings/api-keys/columns.tsx`,
    "features/api-keys/components/columns.tsx",
  ],
  [
    `${ORG}/settings/api-keys/create-api-key.tsx`,
    "features/api-keys/components/create-api-key.tsx",
  ],

  // billing
  [
    `${ORG}/billing/_components/payment-methods/index.tsx`,
    "features/billing/components/payment-methods/index.tsx",
  ],
  [
    `${ORG}/billing/_components/payment-methods/payment-methods-types.ts`,
    "features/billing/components/payment-methods/payment-methods-types.ts",
  ],
  [
    `${ORG}/billing/_components/usage/index.tsx`,
    "features/billing/components/usage/index.tsx",
  ],
  [
    `${ORG}/billing/_components/usage/subscription-menu.tsx`,
    "features/billing/components/usage/subscription-menu.tsx",
  ],
  [
    `${ORG}/billing/invoices/page.client.tsx`,
    "features/billing/components/invoices-page.tsx",
  ],
  [
    `${ORG}/billing/upgrade/page.client.tsx`,
    "features/billing/components/upgrade/upgrade-page.tsx",
  ],
  [
    `${ORG}/billing/upgrade/plan-card.tsx`,
    "features/billing/components/upgrade/plan-card.tsx",
  ],
  [
    `${ORG}/billing/upgrade/upgrade-button.tsx`,
    "features/billing/components/upgrade/upgrade-button.tsx",
  ],

  // webhooks
  [
    `${ORG}/webhooks/page.client.tsx`,
    "features/webhooks/components/webhooks-page.tsx",
  ],

  // connectors
  [
    `${NS}/connectors/empty-state.tsx`,
    "features/connectors/components/empty-state.tsx",
  ],

  // documents + ingest
  [
    `${NS}/documents/page.client.tsx`,
    "features/documents/components/documents-page.tsx",
  ],
  [`${NS}/documents/actions.tsx`, "features/documents/components/actions.tsx"],
  [
    `${NS}/documents/api-ingest-modal.tsx`,
    "features/documents/components/api-ingest-modal.tsx",
  ],
  [
    `${NS}/documents/chunks-drawer.tsx`,
    "features/documents/components/chunks-drawer.tsx",
  ],
  [`${NS}/documents/columns.tsx`, "features/documents/components/columns.tsx"],
  [
    `${NS}/documents/config-modal.tsx`,
    "features/documents/components/config-modal.tsx",
  ],
  [
    `${NS}/documents/document-actions.tsx`,
    "features/documents/components/document-actions.tsx",
  ],
  [
    `${NS}/documents/document-size-tooltip.tsx`,
    "features/documents/components/document-size-tooltip.tsx",
  ],
  [
    `${NS}/documents/documents-columns.tsx`,
    "features/documents/components/documents-columns.tsx",
  ],
  [
    `${NS}/documents/paginated-table.tsx`,
    "features/documents/components/paginated-table.tsx",
  ],
  [
    `${NS}/documents/paginated-table-header.tsx`,
    "features/documents/components/paginated-table-header.tsx",
  ],
  [
    `${NS}/documents/use-documents.ts`,
    "features/documents/hooks/use-documents.ts",
  ],
  [`${NS}/documents/use-jobs.ts`, "features/documents/hooks/use-jobs.ts"],
  [
    `${NS}/documents/use-pending-jobs.ts`,
    "features/documents/hooks/use-pending-jobs.ts",
  ],
  [
    `${NS}/documents/ingest-modal/index.tsx`,
    "features/documents/components/ingest-modal/index.tsx",
  ],
  [
    `${NS}/documents/ingest-modal/config.tsx`,
    "features/documents/components/ingest-modal/config.tsx",
  ],
  [
    `${NS}/documents/ingest-modal/crawl-form.tsx`,
    "features/documents/components/ingest-modal/crawl-form.tsx",
  ],
  [
    `${NS}/documents/ingest-modal/files-form.tsx`,
    "features/documents/components/ingest-modal/files-form.tsx",
  ],
  [
    `${NS}/documents/ingest-modal/shared.tsx`,
    "features/documents/components/ingest-modal/shared.tsx",
  ],
  [
    `${NS}/documents/ingest-modal/text-form.tsx`,
    "features/documents/components/ingest-modal/text-form.tsx",
  ],
  [
    `${NS}/documents/ingest-modal/youtube-form.tsx`,
    "features/documents/components/ingest-modal/youtube-form.tsx",
  ],
  [
    `${NS}/documents/ingest-modal/use-ingest.ts`,
    "features/documents/hooks/use-ingest.ts",
  ],

  // hosting settings (dashboard)
  [
    `${NS}/hosting/page.client.tsx`,
    "features/hosting/components/hosting-page.tsx",
  ],
  [
    `${NS}/hosting/empty-state.tsx`,
    "features/hosting/components/empty-state.tsx",
  ],
  [
    `${NS}/hosting/use-hosting-form.ts`,
    "features/hosting/hooks/use-hosting-form.ts",
  ],
  [
    `${NS}/hosting/components/deployment-status-bar.tsx`,
    "features/hosting/components/deployment-status-bar.tsx",
  ],
  [
    `${NS}/hosting/components/hosting-layout.tsx`,
    "features/hosting/components/hosting-layout.tsx",
  ],
  [
    `${NS}/hosting/components/hosting-preview.tsx`,
    "features/hosting/components/hosting-preview.tsx",
  ],
  [
    `${NS}/hosting/components/hosting-tabs.tsx`,
    "features/hosting/components/hosting-tabs.tsx",
  ],
  [
    `${NS}/hosting/components/preview-action-buttons.tsx`,
    "features/hosting/components/preview-action-buttons.tsx",
  ],
  [
    `${NS}/hosting/components/social-share-card.tsx`,
    "features/hosting/components/social-share-card.tsx",
  ],
  [
    `${NS}/hosting/components/tabs/ai-engine-tab.tsx`,
    "features/hosting/components/tabs/ai-engine-tab.tsx",
  ],
  [
    `${NS}/hosting/components/tabs/connectivity-tab.tsx`,
    "features/hosting/components/tabs/connectivity-tab.tsx",
  ],
  [
    `${NS}/hosting/components/tabs/general-tab.tsx`,
    "features/hosting/components/tabs/general-tab.tsx",
  ],
  [
    `${NS}/hosting/components/tabs/opengraph-tab.tsx`,
    "features/hosting/components/tabs/opengraph-tab.tsx",
  ],
  [
    `${NS}/hosting/components/tabs/security-tab.tsx`,
    "features/hosting/components/tabs/security-tab.tsx",
  ],
  [
    `${NS}/hosting/components/tabs/types.ts`,
    "features/hosting/components/tabs/types.ts",
  ],
  [
    `${NS}/hosting/domain-card/index.tsx`,
    "features/hosting/components/domain-card/index.tsx",
  ],
  [
    `${NS}/hosting/domain-card/dns-record.tsx`,
    "features/hosting/components/domain-card/dns-record.tsx",
  ],

  // playground
  [
    `${NS}/playground/api-dialog.tsx`,
    "features/playground/components/api-dialog.tsx",
  ],
  [
    `${NS}/playground/chat-actions.tsx`,
    "features/playground/components/chat-actions.tsx",
  ],
  [
    `${NS}/playground/chat-settings.tsx`,
    "features/playground/components/chat-settings.tsx",
  ],
  [
    `${NS}/playground/search/page.client.tsx`,
    "features/playground/components/search-page.tsx",
  ],

  // quick start
  [
    `${NS}/quick-start/page.client.tsx`,
    "features/quick-start/components/quick-start-page.tsx",
  ],
  [
    `${NS}/quick-start/onboarding-progress.tsx`,
    "features/quick-start/components/onboarding-progress.tsx",
  ],
];

/** Client route files whose whole body moves; the route file re-exports it. */
const EXTRACTS: [string, string][] = [
  [
    "app/hosting-not-found/page.tsx",
    "features/hosting-site/components/hosting-not-found-page.tsx",
  ],
  [
    `${HOSTED}/not-allowed/page.tsx`,
    "features/hosting-site/components/not-allowed-page.tsx",
  ],
  [
    `${HOSTED}/(defaultLayout)/search/page.tsx`,
    "features/hosting-site/components/search-page.tsx",
  ],
  [
    `${NS}/playground/page.tsx`,
    "features/playground/components/playground-page.tsx",
  ],
  [
    `${ORG}/webhooks/new/page.tsx`,
    "features/webhooks/components/new-webhook-page.tsx",
  ],
  [
    `${ORG}/webhooks/[webhookId]/layout.tsx`,
    "features/webhooks/components/webhook-detail-layout.tsx",
  ],
  [
    `${ORG}/webhooks/[webhookId]/page.tsx`,
    "features/webhooks/components/webhook-detail-page.tsx",
  ],
  [
    `${ORG}/webhooks/[webhookId]/edit/page.tsx`,
    "features/webhooks/components/edit-webhook-page.tsx",
  ],
];

const SCAN_DIRS = [`${web}/src`, `${web}/test`, `${web}/e2e`];
const CODE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs)$/;
const RESOLVE_EXT = [".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx"];
const SUPPRESSIONS = "eslint-suppressions.json";
const DOCS_DIR = "internal-docs";

/** repo-relative posix path helpers */
const abs = (p: string) => join(root, ...p.split("/"));
const toPosix = (p: string) => p.split(sep).join("/");
const exists = (p: string) => existsSync(abs(p));
const isFile = (p: string) => exists(p) && statSync(abs(p)).isFile();
const read = (p: string) => readFileSync(abs(p), "utf8");
const inSrc = (p: string) => `${src}/${p}`;

const stubFor = (to: string) =>
  `export { default } from "@/${to.replace(/\.tsx?$/, "")}";\n`;
/** formatting-insensitive comparison for an already written re-export */
const sameCode = (a: string, b: string) =>
  a.replace(/[\s,]/g, "") === b.replace(/[\s,]/g, "");

const walk = (dir: string, out: string[] = []): string[] => {
  if (!exists(dir)) return out;
  for (const entry of readdirSync(abs(dir), { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(path, out);
    else if (CODE_EXT.test(entry.name)) out.push(path);
  }
  return out;
};

// ---------------------------------------------------------------- plan

type Step = { from: string; to: string; stub?: string };

const errors: string[] = [];
const steps: Step[] = [];

for (const [from, to] of MOVES) {
  const [f, t] = [inSrc(from), inSrc(to)];
  if (isFile(f) && exists(t)) errors.push(`both exist: ${f} and ${t}`);
  else if (isFile(f)) steps.push({ from: f, to: t });
  else if (!exists(t)) errors.push(`missing: ${f} (and ${t})`);
}

for (const [from, to] of EXTRACTS) {
  const [f, t] = [inSrc(from), inSrc(to)];
  const stub = stubFor(to);
  if (exists(t)) {
    if (!isFile(f) || !sameCode(read(f), stub)) {
      errors.push(`both exist: ${f} is not the expected re-export of ${t}`);
    }
  } else if (isFile(f)) steps.push({ from: f, to: t, stub });
  else errors.push(`missing: ${f} (and ${t})`);
}

if (errors.length > 0) {
  console.error(`move-colocated: ${errors.length} problem(s)`);
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}

/** current path → path after the moves (only for files that move) */
const moved = new Map(steps.map((s) => [s.from, s.to]));
/** every MOVES entry, so imports of a path moved by an earlier run still map */
const planned = new Map(MOVES.map(([from, to]) => [inSrc(from), inSrc(to)]));
const after = (p: string) =>
  moved.get(p) ?? (isFile(p) ? p : (planned.get(p) ?? p));

// ---------------------------------------------------------------- imports

/** Resolves a specifier written in `file` to an existing repo path. */
const resolve = (file: string, spec: string): string | undefined => {
  let base: string;
  if (spec.startsWith("@/")) base = `${src}/${spec.slice(2)}`;
  else if (spec.startsWith("./") || spec.startsWith("../")) {
    base = posix.normalize(posix.join(posix.dirname(file), spec));
  } else return undefined;
  const candidates = [base, ...RESOLVE_EXT.map((ext) => base + ext)];
  return (
    candidates.find((path) => isFile(path)) ??
    candidates.find((path) => planned.has(path))
  );
};

const featureOf = (p: string) =>
  /^apps\/web\/src\/features\/[^/]+\//.exec(p)?.[0];

/** The specifier for `target` as seen from `file` (both post-move paths). */
const specifier = (file: string, target: string) => {
  const bare = target.replace(/\.(tsx?|jsx?)$/, "").replace(/\/index$/, "");
  const feature = featureOf(file);
  if (feature && target.startsWith(feature)) {
    const rel = posix.relative(posix.dirname(file), bare);
    return rel.startsWith(".") ? rel : `./${rel}`;
  }
  return `@/${posix.relative(src, bare)}`;
};

// string literals that look like module paths: "@/…", "./…", "../…"
const LITERAL = /(["'])((?:@\/|\.{1,2}\/)[^"'\n$]*)\1/g;

const rewrite = (file: string, code: string) => {
  const target = after(file);
  return code.replace(LITERAL, (whole, quote: string, spec: string) => {
    const resolved = resolve(file, spec);
    if (!resolved) return whole;
    const relativeFromMoved = target !== file && !spec.startsWith("@/");
    if (after(resolved) === resolved && !relativeFromMoved) return whole;
    return `${quote}${specifier(target, after(resolved))}${quote}`;
  });
};

const touched = new Set<string>();
const writes = new Map<string, string>();

for (const file of SCAN_DIRS.flatMap((dir) => walk(dir))) {
  const code = read(file);
  const next = rewrite(file, code);
  if (next !== code) {
    writes.set(file, next);
    touched.add(after(file));
  }
}

// ---------------------------------------------------------------- report

console.log(
  `move-colocated: ${steps.length} file(s) to move, ${writes.size} file(s) to rewrite${dryRun ? " (dry run)" : ""}`,
);
for (const step of steps) {
  console.log(
    `  ${step.stub ? "extract" : "move"}  ${step.from}\n       → ${step.to}`,
  );
}
if (dryRun) {
  for (const file of writes.keys()) console.log(`  rewrite ${file}`);
  process.exit(0);
}

// ---------------------------------------------------------------- apply

for (const [file, code] of writes) writeFileSync(abs(file), code);

for (const step of steps) {
  mkdirSync(dirname(abs(step.to)), { recursive: true });
  renameSync(abs(step.from), abs(step.to));
  touched.add(step.to);
  if (step.stub) {
    writeFileSync(abs(step.from), step.stub);
    touched.add(step.from);
  }
}

// drop directories the moves left empty, up to src/app
const prune = (dir: string) => {
  for (let d = dir; d.startsWith(`${src}/app/`); d = posix.dirname(d)) {
    if (!exists(d) || readdirSync(abs(d)).length > 0) return;
    rmdirSync(abs(d));
  }
};
for (const step of steps) prune(posix.dirname(step.from));

// rename moved paths in the lint suppressions (keys sorted, layout as
// `bun lint --suppress-all` writes it)
if (exists(SUPPRESSIONS) && moved.size > 0) {
  const raw = read(SUPPRESSIONS);
  const data = JSON.parse(raw) as Record<string, unknown>;
  const renamed = Object.entries(data).map(
    ([key, value]) => [after(key), value] as const,
  );
  if (renamed.some(([key], i) => key !== Object.keys(data)[i])) {
    renamed.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    writeFileSync(
      abs(SUPPRESSIONS),
      JSON.stringify(Object.fromEntries(renamed), null, 2) +
        (raw.endsWith("\n") ? "\n" : ""),
    );
    console.log(`  updated ${SUPPRESSIONS}`);
  }
}

// rename moved paths mentioned in internal docs
if (exists(DOCS_DIR) && moved.size > 0) {
  const docs = readdirSync(abs(DOCS_DIR), { recursive: true })
    .map((entry) => `${DOCS_DIR}/${toPosix(String(entry))}`)
    .filter((path) => path.endsWith(".md") && isFile(path));
  for (const doc of docs) {
    let text = read(doc);
    for (const [from, to] of moved) text = text.split(from).join(to);
    if (text !== read(doc)) {
      writeFileSync(abs(doc), text);
      console.log(`  updated ${doc}`);
    }
  }
}

// rewritten imports change the import groups; let the formatter re-sort them
const files = [...touched].filter((p) => isFile(p));
if (files.length > 0) {
  const fmt = spawnSync("bun", ["fmt", ...files], {
    cwd: root,
    stdio: "inherit",
  });
  if (fmt.status !== 0) process.exit(fmt.status ?? 1);
}

console.log(
  `move-colocated: moved ${steps.length}, rewrote ${writes.size}; remaining colocated modules: ${
    walk(`${src}/app`)
      .map((p) => relative(abs(`${src}/app`), abs(p)))
      .filter((p) => !p.startsWith("api"))
      .filter(
        (p) =>
          !/(^|\/)(page|layout|loading|not-found|global-error|route|manifest|robots|sitemap|providers)\.tsx?$/.test(
            toPosix(p),
          ),
      ).length
  }`,
);
