# Database migrations

Internal runbook. Migrations live in `packages/db/prisma/migrations` and run in
production through [`deploy.yml`](../../.github/workflows/deploy.yml) (see
[deploy.md](./deploy.md)). Both regions (US, EU) have their own database.

## Rules

- **Expand/contract only.** Prisma (and Drizzle `select()` / RQB) select every
  column in the schema file, so a schema-file change is itself code that
  depends on its migration.
- **Migration-first hold** for any PR touching `packages/db/prisma/**` or
  `packages/db/drizzle/**` (the `migration-lint` check fails without the
  `migration` label): auto-assign off on **both** Vercel projects → merge →
  `scripts/ops/pg-dump.sh` per region → approve migrate US, EU in `deploy.yml`
  → migrated (the Trigger.dev deploy follows in the same run) →
  `vercel promote` both → auto-assign on. Steps below.
- **Drops in two steps**: (1) remove the column/table from the schema file +
  relations (code stops selecting it); commit the generated drop migration
  rewritten as a no-op with a comment; (2) ≥ 7 days later, a new migration
  with `DROP … IF EXISTS`, after old Trigger.dev versions have no running runs
  (max 3600 s × 3 attempts).
- **Dependent app code merges only after the migration ran in both regions.**
  Payload-shape changes ship task-side first; the dependent PR merges only
  after that `deploy.yml` run is green. Tasks accept N-1 payload shapes.
- **squawk clean; `lock_timeout` + `statement_timeout`; manual pg_dump before
  approving.**

## Writing a migration

1. Change `packages/db/prisma/schema/*` and run `bun run db:migrate` against
   your local database.
2. Lint it like CI does:
   `npx squawk-cli@2.75.0 --config .squawk.toml packages/db/prisma/migrations/<name>/migration.sql`.
   [`.squawk.toml`](../../.squawk.toml) turns off style rules that don't fit
   Prisma output; the safety rules stay. To accept a finding (small table,
   reviewed), put `-- squawk-ignore <rule>` above the statement with the
   reason on the line before.
3. Indexes on large tables: create them by hand first with
   `CREATE INDEX CONCURRENTLY` (outside a transaction) in both regions, then
   commit the migration as `CREATE INDEX IF NOT EXISTS`.
4. Open the PR with the `migration` label.

## Releasing: migration-first hold

1. Both Vercel projects → Settings → Environments → Production →
   **Auto-assign Custom Production Domains = off**.
2. Merge the PR once CI is green.
3. In the `deploy.yml` run for the merge commit, `migrate-status` lists the
   pending migration names per region in the run summary.
4. From your main checkout, take a restore point per region:
   `scripts/ops/pg-dump.sh us` and `scripts/ops/pg-dump.sh eu`.
5. Approve `migrate-apply (us)`, then `migrate-apply (eu)` (environments
   `db-us-prod`, `db-eu-prod`). A failed US migration stops EU.
6. The `trigger` jobs deploy both regions in the same run.
7. `vercel promote <deployment of the merge commit>` in both projects, then
   turn auto-assign back on.
8. `scripts/smoke.sh` on both API hosts.

If another commit lands on main while a run waits for approval, approve the
**newest** run and reject the older one: an older run re-checks main after
approval and skips itself.

## How deploy.yml runs migrations

- `migrate-status (<region>)`, environment `db-<region>-status` (main only, no
  reviewers), secret `DATABASE_URL_RO`: a read-only role runs
  `prisma migrate status`.
- `migrate-apply (<region>)`, only when something is pending, environment
  `db-<region>-prod` (required reviewer, main only), secret `DIRECT_URL`:
  `prisma migrate deploy`, then status again (must be up to date).

Both go through [`scripts/ci/db-migrate.ts`](../../scripts/ci/db-migrate.ts):

- The URL must be the Supabase **session pooler** (port 5432, IPv4: runners
  have no IPv6; the transaction pooler on 6543 is refused) with no `ssl*` or
  `options` parameters.
- Region guard: the EU URL must match the EU host pattern
  (`EU_DATABASE_HOST_PATTERN`, `packages/utils/src/region-guard.ts`); the US
  URL must not.
- Timeouts: `options=-c lock_timeout=… -c statement_timeout=…` on the URL.
  Apply defaults: 10 s / 15 min (environment variables
  `MIGRATE_LOCK_TIMEOUT_MS`, `MIGRATE_STATEMENT_TIMEOUT_MS`); status: 5 s / 60 s.
- EU TLS: verified against the Supabase root CA in `packages/db/src/ssl.ts`,
  host name included. Prisma's schema engine takes the CA as
  `sslcert=<file>&sslaccept=strict`; it **ignores** libpq's
  `sslrootcert`/`sslmode=verify-full` and `PGOPTIONS` (checked with Prisma
  7.4: a wrong CA still connected with `verify-full`).
- Before Prisma runs, a guard query on the same connection checks the timeouts
  (`pg_settings`) and, on EU, `pg_stat_ssl.ssl`.
- Logs show migration names, Prisma error codes and SQLSTATE only: Actions
  logs are public and Prisma's own output includes the database host. Read
  the full error locally (`bun run db:status:eu` etc. from the main checkout).

If the pooler drops the `options` startup parameter, the guard fails with
"session timeouts not applied". Then set them on the migration role instead,
with the values the job expects:
`ALTER ROLE <role> SET lock_timeout = '10s'; ALTER ROLE <role> SET statement_timeout = '15min';`

## Read-only role (once per region)

```sql
CREATE ROLE deploy_ro LOGIN PASSWORD '<generated>';
GRANT CONNECT ON DATABASE postgres TO deploy_ro;
GRANT USAGE ON SCHEMA public TO deploy_ro;
GRANT SELECT ON public._prisma_migrations TO deploy_ro;
ALTER ROLE deploy_ro SET default_transaction_read_only = on;
```

These grants are enough for `prisma migrate status` and the guard query. On
the Supabase pooler the user name is `deploy_ro.<project-ref>`. Store the
session-pooler URL as `DATABASE_URL_RO` in `db-<region>-status`.

## Restore points

`scripts/ops/pg-dump.sh <us|eu>` reads `DIRECT_URL` (else `DATABASE_URL`) from
`.env` / `.env.eu.local` in your main checkout and writes schema `public` in
custom format to `~/agentset-backups/<region>-<UTC timestamp>.dump`.

- Supabase hosts are verified against the CA in `packages/db/src/ssl.ts`
  (`verify-full`); EU refuses other hosts.
- Credentials go through a temporary passfile, never the command line.
- `pg_dump` must be at least the server's major version; `PG_BIN=<dir>`
  selects a client.
- Only some tables: `scripts/ops/pg-dump.sh eu -- -t public.document`.
- Dumps stay on your machine: never commit, upload or attach them.

Recover rows from a dump into a scratch database, then reconcile with a
reviewed SQL script (never restore over prod without an explicit decision):

```bash
pg_restore --data-only -t <table> -d <scratch-db> ~/agentset-backups/<region>-<ts>.dump
```

### Restore drill

Once, before the first automated apply, and after changing the script:

```bash
scripts/ops/pg-dump.sh us
docker run -d --name agentset-restore-drill -p 55432:5432 \
  -e POSTGRES_PASSWORD=drill postgres:17-alpine
pg_restore --no-owner --no-privileges --clean --if-exists --exit-on-error \
  -d postgresql://postgres:drill@localhost:55432/postgres \
  ~/agentset-backups/us-<ts>.dump
psql postgresql://postgres:drill@localhost:55432/postgres \
  -c 'select count(*) from _prisma_migrations'
docker rm -f agentset-restore-drill
```

Use client tools at least as new as the server (17). `--clean --if-exists` is
needed because the dump creates schema `public`.
