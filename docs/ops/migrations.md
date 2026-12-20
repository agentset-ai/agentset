# Database migrations

Internal runbook. Migrations live in `packages/db/prisma/migrations` and run in
production through [`deploy.yml`](../../.github/workflows/deploy.yml) (see
[deploy.md](./deploy.md)). Both regions (US, EU) have their own database.

## Rules

- **Expand/contract only.** Prisma (and Drizzle `select()` / RQB) select every
  column in the schema file, so a schema-file change is itself code that
  depends on its migration.
- **Migration-first hold** for any PR touching `packages/db/prisma/**` (the
  `migration-lint` check fails without the `migration` label; `packages/db/drizzle/**`
  joins once `deploy.yml` applies Drizzle migrations, L4-02): auto-assign off on **both** Vercel projects → merge →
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
- **squawk clean; every migration starts with `SET lock_timeout` +
  `SET statement_timeout`; manual pg_dump before approving.**

## Writing a migration

1. Change `packages/db/prisma/schema/*` and run `bun run db:migrate` against
   your local database.
   Until L4-02 the same change also goes into the Drizzle schema and a
   regenerated Drizzle baseline, checked by `bun run db:check`
   ([drizzle.md](./drizzle.md#schema-changes-until-l4-02)).
2. Put the timeouts first (the pooler drops per-connection timeouts and
   `deploy.yml` refuses a pending migration without them):

   ```sql
   SET lock_timeout = '10s';
   SET statement_timeout = '15min';
   ```

3. Lint it like CI does:
   `npx squawk-cli@2.75.0 --config .squawk.toml packages/db/prisma/migrations/<name>/migration.sql`.
   [`.squawk.toml`](../../.squawk.toml) turns off style rules that don't fit
   Prisma output; the safety rules stay. To accept a finding (small table,
   reviewed), put `-- squawk-ignore <rule>` above the statement with the
   reason on the line before.
4. Indexes on large tables: create them by hand first with
   `CREATE INDEX CONCURRENTLY` (outside a transaction) in both regions, then
   commit the migration as `CREATE INDEX IF NOT EXISTS`.
5. Open the PR with the `migration` label.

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
- Timeouts: the Supabase pooler drops startup options (`options=` on the URL,
  `PGOPTIONS`), so nothing is set per connection. Status: `deploy_ro` role
  defaults 5 s / 60 s, checked by the guard. Apply runs as the owner role
  (shared with the app, so no role defaults): status and apply both refuse a
  pending migration that doesn't start with `SET lock_timeout` and
  `SET statement_timeout`.
- EU TLS: verified against the Supabase root CA in `packages/db/src/ssl.ts`,
  host name included. Prisma's schema engine takes the CA as
  `sslcert=<file>&sslaccept=strict`; it **ignores** libpq's
  `sslrootcert`/`sslmode=verify-full` (checked with Prisma 7.4: a wrong CA
  still connected with `verify-full`). macOS rejects the Supabase chain in
  Prisma (P1011) even with the right CA; Linux (CI) accepts it.
- Before Prisma runs, a guard query on the same connection checks, on status,
  the timeouts (`pg_settings`) and, on EU, `pg_stat_ssl.ssl`.
- Logs show migration names, Prisma error codes and SQLSTATE only: Actions
  logs are public and Prisma's own output includes the database host. Read
  the full error locally (`bun run db:status:eu` etc. from the main checkout).

## Read-only role (once per region)

```sql
CREATE ROLE deploy_ro LOGIN PASSWORD '<generated>';
GRANT CONNECT ON DATABASE postgres TO deploy_ro;
GRANT USAGE ON SCHEMA public TO deploy_ro;
GRANT SELECT ON public._prisma_migrations TO deploy_ro;
ALTER ROLE deploy_ro SET default_transaction_read_only = on;
ALTER ROLE deploy_ro SET lock_timeout = '5000';
ALTER ROLE deploy_ro SET statement_timeout = '60000';
-- where RLS is on for _prisma_migrations (US), else status sees no rows
CREATE POLICY deploy_ro_read ON public._prisma_migrations
  FOR SELECT TO deploy_ro USING (true);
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

## Data repairs

One-off scripts that fix rows run by hand from your main checkout, per region
(US, then EU), at a low-traffic time, after the code that stops writing the
bad rows is live in that region. They take the target first (`us|eu|local`,
connection rules as `migrate.ts`: session/direct URL without query string,
TLS verified, EU host check), refuse to run without `--dry-run` or `--apply`
and print counts only. Record the counts (never rows) on the PR.

`packages/api/scripts/repair-b11.ts` (hosting rerank configs stored without a
model), with `DATABASE_URL` = the region's session-pooler URL (the one
`pg-dump.sh` reads as `DIRECT_URL`):

```bash
scripts/ops/pg-dump.sh us -- -t 'public."Hosting"'   # restore point
cd packages/api
DATABASE_URL='<us session-pooler URL>' bun scripts/repair-b11.ts us --dry-run   # N match
DATABASE_URL='<us session-pooler URL>' bun scripts/repair-b11.ts us --apply     # N matched, N repaired, 0 match after
DATABASE_URL='<us session-pooler URL>' bun scripts/repair-b11.ts us --apply     # 0 matched, 0 repaired, 0 match after
```

`--apply` rolls back unless the same predicate matches 0 rows afterwards.
