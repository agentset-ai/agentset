# CI

`.github/workflows/ci.yml` runs on every pull request (label changes included) and every push to `main`. The required check is `ci-gate`, which covers every job below. `deploy.yml` runs after a green `CI` on `main`.

| Job                 | Checks                                                                                                                                                                                                                                                                                  | Locally                                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `static`            | `bun run ci:static` (format, route tree, lockfile floors, Vercel Bun pin, lint, sherif, ast-grep, typecheck), lint suppressions never grow vs the base (`scripts/lint-ratchet.ts`), jobs bundle builds with pg external (`bun run bundle:check` in `packages/jobs`), actionlint, zizmor | `bun run ci:static`, `actionlint`, `zizmor .github` |
| `unit`              | `bun run test`, only affected packages on PRs; on `main` also `bun run test:coverage`, uploaded as the `coverage` artifact                                                                                                                                                              | `bun run test`                                      |
| `integration`       | `bun run test:integration` on Postgres 17 + Redis 7 + SRH (`tooling/test-utils/compose.yml`), in `UTC` and `Africa/Cairo`                                                                                                                                                               | see `tooling/test-utils/README.md`                  |
| `contract`          | `bun run test:contract`: public API goldens, US + EU, both mounts (`packages/api/test/contract`)                                                                                                                                                                                        | same services                                       |
| `authz`             | `bun run test:authz`: G-authz, every RPC procedure × principal with secret-leak checks (`packages/api/test/authz`)                                                                                                                                                                      | same services                                       |
| `db`                | `bun run db:check` (G-db): drizzle-kit has nothing to generate, `migrate.ts` from zero matches `packages/db/test/schema.fingerprint` (regenerate with `bun run db:check --write` in `packages/db`), baseline rehearsal on a Prisma-era stand-in                                         | same services                                       |
| `node22`            | unit suites and the goldens on Node 22, which `engines` still admits (production and the other jobs run Node 24)                                                                                                                                                                        |                                                     |
| `audit`             | high and critical `bun audit` advisories, minus `.github/audit-ignore.txt`                                                                                                                                                                                                              | `bun scripts/audit-deps.ts`                         |
| `dependency-review` | new dependencies with high advisories (PRs only)                                                                                                                                                                                                                                        |                                                     |
| `openapi`           | `openapi/us.json` and `openapi/eu.json` equal the generator output; `oasdiff breaking` against the base branch fails on any error-level change                                                                                                                                          | `bun run openapi:check`                             |
| `e2e (us\|eu)`      | Playwright against the production build (`vite build`, Nitro node-server), external services faked; full suite in both regions on PRs and `main`                                                                                                                                        | `bun run e2e` (see `apps/web/playwright.config.ts`) |
| `sdk-compat`        | TS `agentset@1.9.1` + Python `agentset==0.7.1` and `==0.8.0` against the US build; `e2e/sdk/expected-failures.json` only shrinks                                                                                                                                                        | `bun run e2e:sdk`                                   |
| `migration-lint`    | PRs touching `packages/db/drizzle`: baseline never edited, squawk, `migration` label                                                                                                                                                                                                    |                                                     |
| `ci-gate`           | every job passed (`dependency-review` and `migration-lint` skip outside PRs)                                                                                                                                                                                                            |                                                     |

## Changing the public API

1. Change the schemas, then `bun run openapi:gen` and commit `openapi/`.
2. A breaking change needs a decision id, a docs changelog entry and one line per change in `.oasdiff-err-ignore.txt` (format in `.oasdiff.yaml`). `oasdiff breaking origin/main:openapi/us.json openapi/us.json` from the repo root lists the changes not accepted yet (same for `eu`).

`scripts/openapi-hash.sh` prints a key-order independent hash, to compare a served `/openapi.json` with `openapi/<region>.json`.

## Audit ignore list

`.github/audit-ignore.txt` holds the accepted advisories, each with an expiry date. An unlisted high or critical advisory fails `audit`, and so does an expired entry: upgrade the package (`bun audit fix`) or check the advisory again and renew the date. Entries that no longer apply are reported; delete them.

## Workflow rules

- Top-level `permissions: {}`; each job asks for what it needs.
- Actions pinned by commit SHA (Renovate bumps the digests); every checkout has `persist-credentials: false`.
- No secrets at install, and no database URL: install runs no code that needs one.
- Env validation: the env modules validate on import unless `SKIP_ENV_VALIDATION=1` (`CI` no longer skips). Only `static` and `unit` set it; `e2e` and `sdk-compat` build with a complete placeholder env and validate, like Vercel builds. A variable the schemas require must exist in both Vercel projects (Production + Preview) before merge, or their builds fail.
- Turbo remote cache needs the `TURBO_TOKEN` secret and `TURBO_TEAM` variable, and is used only on pushes to `main`: the token can write, and PR code (Renovate bumps included) must not be able to poison the cache. PRs use the local cache only.
- A newer push cancels the running CI for the same PR or branch, `main` included.
- Workflow changes must pass actionlint and zizmor (both run in `static`).

## Renovate

`renovate.json`: weekly (Monday before 06:00 UTC), 3-day minimum release age, monthly lockfile maintenance. Security fixes skip the wait and get the `security` label. Majors wait for approval on the dependency dashboard. GR5 packages are pinned exactly; lockstep sets (trigger.dev, oRPC, drizzle, TanStack + Vite + Nitro, better-auth, AI SDK, zod) come as one PR each. Node version bumps are manual.
