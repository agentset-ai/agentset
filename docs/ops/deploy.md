# Deploying

Internal runbook. Two regions, US and EU, each with its own Vercel project,
Trigger.dev project and database.

## What deploys how

| Part                                | How                                                                                    | Gate                                                       |
| ----------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Web (`apps/web`)                    | Vercel Git integration, one project per region, Root Directory `apps/web`              | Deployment Checks: production promotion requires `ci-gate` |
| DB migrations                       | [`deploy.yml`](../../.github/workflows/deploy.yml) after `ci` passes on a push to main | approval per region ([migrations.md](./migrations.md))     |
| Trigger.dev tasks (`packages/jobs`) | `deploy.yml`, after the migrate jobs                                                   | region guard, env-scoped keys                              |

Order per region: **migrate → Trigger.dev → web**. Vercel builds in parallel
and promotion waits only for `ci-gate`, so:

- schema changes ship with the migration-first hold (auto-assign off until the
  migration ran, [migrations.md](./migrations.md));
- task payload changes ship task-side first; the PR that sends the new shape
  merges after that `deploy.yml` run is green. Tasks accept N-1 payloads.

## deploy.yml

Runs on `workflow_run` of the `CI` workflow (completed, branch main) and on
manual dispatch. Every job:

- runs only for a **successful same-repo push** to main, or a dispatch. A fork
  PR from `<fork>:main` yields a CI run with `head_branch == main` too, and
  `workflow_run` would run it in this repo's context, hence the full guard
  (`conclusion`, `event == push`, `head_branch`, `head_repository`);
- checks out `workflow_run.head_sha`, the commit CI verified (under
  `workflow_run`, `GITHUB_SHA` is main's latest commit);
- fails if that commit isn't on main, and **skips itself (success)** once main
  has moved on: a newer run deploys. If main's newest CI run then fails,
  nothing deploys until the next green push or a manual dispatch.

Jobs:

1. `plan`: Trigger.dev regions from the dispatch input `regions`, else the
   repository variable `TRIGGER_DEPLOY_REGIONS`, else `us,eu`.
2. `migrate-status (us|eu)`: pending Drizzle migrations, read-only
   (`packages/db/scripts/status.ts`).
3. `migrate-apply (us|eu)`: only regions with pending migrations, US then EU,
   each waiting for approval (`packages/db/scripts/migrate.ts`).
4. `trigger (us|eu)`: needs the migrate jobs (a skipped apply is fine, a
   failed or rejected one stops the deploy). Region guard (environment
   `DEPLOYMENT_REGION` equals the region; `TRIGGER_PROJECT_ID` set and equal
   to `TRIGGER_PROJECT_REF`; EU runs `scripts/check-eu-env.ts`), then
   `bun run deploy --env prod --project-ref <ref> --external-id <sha> --skip-sync-env-vars`.
   Each environment's `TRIGGER_ACCESS_TOKEN` is that project's **prod
   Deploy-only key**, so a US key can't deploy the EU project. Env vars stay
   managed in each Trigger.dev project. The bundle has no Prisma and keeps
   `pg` external (`build.external`, installed in the image); CI's `static`
   job checks both with `bun run bundle:check` (`trigger build`, no
   credentials).

Concurrency: one apply per region (`deploy-db-<region>`), one Trigger.dev
deploy per region (`deploy-trigger-<region>`), never cancelled mid-way.
Every main push deploys both regions (no change detection); deploying the same
SHA again returns the existing version (`--external-id`).

Manual runs (from main): `gh workflow run deploy.yml`, one region:
`gh workflow run deploy.yml -f regions=us`.

Until `deploy.yml` has had its first green run, a merge touching
`packages/jobs` or a package bundled into tasks is deployed by hand the same
day: `cd packages/jobs && bun run trigger:deploy:eu` → one EU ingest
round-trip → `bun run trigger:deploy`.

## GitHub setup

Environments (deployment branches: `main` only):

| Environment                          | Secrets                                                                    | Variables                                                                                             | Reviewers     |
| ------------------------------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------- |
| `db-us-status`, `db-eu-status`       | `DATABASE_URL_RO` (role `deploy_ro`, session pooler 5432, no query string) |                                                                                                       | none          |
| `db-us-prod`, `db-eu-prod`           | `DIRECT_URL` (migration role, session pooler 5432, no query string)        |                                                                                                       | required: you |
| `trigger-us-prod`, `trigger-eu-prod` | `TRIGGER_ACCESS_TOKEN` (prod, Deploy-only, env-scoped)                     | `TRIGGER_PROJECT_REF`, `TRIGGER_PROJECT_ID` (both the project ref), `DEPLOYMENT_REGION` (`us` / `eu`) | none          |

Create the environments before `deploy.yml` lands on main: GitHub creates a
missing environment on first use, without reviewers or branch rules. Keep
these secrets in the environments only, never as repository secrets (those
reach every job).

Repository variable `TRIGGER_DEPLOY_REGIONS` (optional; `eu` holds US task
deploys during an EU-first window).

The CI workflow must be named `CI` (`deploy.yml` matches it by name). Required
status check on main: `ci-gate` (it covers e2e, sdk-compat and migration-lint).

## Smoke test

Keyless, read-only, prints no bodies:

```bash
scripts/smoke.sh https://api.agentset.ai
scripts/smoke.sh https://api.eu.agentset.ai
# protected deployment URL: VERCEL_AUTOMATION_BYPASS_SECRET=… scripts/smoke.sh https://<deployment>.vercel.app --region eu
```

Checks `/api/health` (healthy, function in the right region via
`x-vercel-id`), `/openapi.json` equal to `openapi/<region>.json` (skipped until
that file exists), `/v1/namespace` and `/api/v1/namespace` without a key → 401
error envelope with `Content-Type: application/json`, and the app login page.
`--no-login` skips the login page (the Start build has no pages yet);
`--function-region <id>` also requires the health check to run in that region;
`--api-not-found` makes the namespace checks expect the JSON 404 `not_found`
envelope of unmatched API paths (M-1) instead of the 401 (a Start build whose
REST handler does not serve the namespace list yet).

## TanStack Start preview

Until the Next → Start switch, production and Git deployments build Next.
The Start build (`apps/web`: `bun run build:start`, Nitro `vercel` preset:
one function, `nodejs24.x`, `maxDuration` 300, regions from
`FUNCTION_REGIONS`, default `iad1` US / `fra1` EU) deploys as a preview only,
by hand:

```bash
VERCEL_ORG_ID=<team id> VERCEL_PROJECT_ID_US=<project id> scripts/preview-start.sh us
VERCEL_ORG_ID=<team id> VERCEL_PROJECT_ID_EU=<project id> scripts/preview-start.sh eu
```

It pulls the project's Preview env, builds locally with only that env plus
`VERCEL=1 VERCEL_ENV=preview NITRO_PRESET=vercel` (env validation on), and
runs `vercel deploy --prebuilt` (never `--prod`). It refuses a project whose
Preview env is the other region.

Before the upload it reads the region the project's production functions run
in (`x-vercel-id` of `https://api.agentset.ai/api/health`, EU
`https://api.eu.agentset.ai`; `PRODUCTION_URL` overrides) and checks the output
with `scripts/vercel-output-check.sh`: Build Output API v3, one function,
`nodejs24.x`, `maxDuration` 300, regions exactly the production region. When
only the region differs, rerun with `FUNCTION_REGIONS=<region>` and set that
variable on the project (Preview and Production) or change
`DEFAULT_FUNCTION_REGIONS` in `apps/web/start-build.ts` before the switch.
After the upload it runs `scripts/smoke.sh <preview-url> --no-login
--function-region <region>`, plus `--api-not-found` while the `listNamespaces`
row of `apps/web/test/contract/cutover.json` is not `orpc` (set
`VERCEL_AUTOMATION_BYPASS_SECRET` for a protected preview). The output summary,
the preview URL and the smoke result go in the PR body. The output check also
runs on its own:

```bash
scripts/vercel-output-check.sh apps/web/.vercel/output us [iad1]
```

## Rollback

**Web (per Vercel project, US and EU separately)**

1. Project → Deployments → last good production deployment → **Instant
   Rollback** (CLI: `vercel rollback <deployment-url> --scope <team>`).
2. Rollback turns off auto-assign of production domains: later merges don't go
   live until it's undone.
3. Fix: revert PR (or fix forward) → merge → new deployment ready → **Undo
   Rollback** / `vercel promote <new-url>` → confirm auto-assign is back on.

**Trigger.dev (per region project)**

1. Dashboard → Deployments (prod) → note the previous version.
2. From `packages/jobs`:
   `TRIGGER_PROJECT_ID=<ref> TRIGGER_ACCESS_TOKEN=<PAT or region prod key> bunx trigger.dev@4.9.10 promote <version> --env prod --project-ref <ref> --skip-update-check`
   (confirm in the first promote drill whether a Deploy-only key can promote;
   otherwise use a PAT).
3. Revert on main → the next `deploy.yml` run deploys the revert as a new
   version. In-flight runs keep their version; tasks accept N-1 payloads.

**DB**

1. Default: roll forward (expand/contract; old code tolerates the new schema).
2. Bad data operation: restore the affected table from the restore point into
   a scratch database and reconcile ([migrations.md](./migrations.md#restore-points)).
   Never a full restore over prod without an explicit decision.
3. Drizzle baseline (L4-02): per region
   `DELETE FROM drizzle.__drizzle_migrations WHERE name = '20261219232249_baseline';`
   (no DDL ran) + revert the PR that switched `deploy.yml` to Drizzle
   ([migrations.md](./migrations.md#baseline-l4-02-once-per-region)).

## EU-first window

Only for the big switches (REST → oRPC, Next → Start, Prisma → Drizzle). One
window at a time, no migrations during a window, only non-live merges
(tests, docs, CI, unused code) while it's open.

Before: every PR in the set green (stacked, rebased on main); no pending
migrations; no other window open; low-traffic time.

1. **Hold US**: US Vercel project → Settings → Environments → Production →
   Auto-assign Custom Production Domains = off. Task changes: repository
   variable `TRIGGER_DEPLOY_REGIONS=eu`. (Next → Start: nothing; the US
   project settings stay on Next until step 5.)
2. **Merge** the set in order, one at a time (rebase the next onto main, wait
   for `ci-gate`); EU checks after each.
3. **EU checks (≤ 30 min)**: `scripts/smoke.sh https://api.eu.agentset.ai` + the
   EU app host; log in; namespace list + search through a TS and a Python SDK
   script with your own test-org key, run locally; for task changes, one
   ingest + delete round-trip.
4. **Watch 24 h**: 5xx by route and p95, new error classes in logs, API status
   mix vs the previous day, auth success, Trigger.dev failures per task
   (Next → Start: also SSE/chat completion and Stripe webhook deliveries).
   **Abort**: EU Instant Rollback (+ Trigger.dev promote EU) → fix forward →
   restart the window.
5. **Promote US**: `vercel promote <latest US deployment>` (Next → Start:
   switch the US project settings); auto-assign back on;
   `gh workflow run deploy.yml -f regions=us`; delete `TRIGGER_DEPLOY_REGIONS`.
   Same smoke test on US.
6. Next → Start only: US stable for 24 h (same signals) before Next is
   deleted. Rolling back that switch also restores the Framework Preset,
   Build Command and Node version recorded in the switch PR, plus an Instant
   Rollback to the last Next deployment.

## Pending cleanup: /api/middleware/\*

The proxy calls the host services in process (L3-01). The five
`/api/middleware/*` routes (`apps/web/src/app/api/(internal-api)/middleware/`)
and `INTERNAL_MIDDLEWARE_SECRET` stay one more release as a compat layer: the
EU project's Skew Protection (max age 12 h) keeps the previous deployment's
proxy serving pinned visitors, and that proxy fetches these routes on the app
host. Without them, those visitors are sent to login and custom domains show
"hosting not found". Nothing in the current code calls them.

- Keep `INTERNAL_MIDDLEWARE_SECRET` set in both Vercel projects until the
  follow-up is live; it is optional in the env schema, so builds don't need it.
- Follow-up, once both regions have run the compat release for more than
  12 h: delete the five routes, `apps/web/src/lib/internal-api.ts`, the
  schema entry in `apps/web/src/env.server.ts`,
  `apps/web/test/internal-middleware-compat.test.ts` and the `.env.example`
  entry; make `findHosting` (`packages/api/src/hosting/resolve.ts`) private
  again; tighten `apps/web/test/host-services-in-process.test.ts` back to
  "routes gone". Then delete the variable from both Vercel projects.
