# Database migrations

Internal runbook. Both regions (US, EU) have their own database. Since L4-02,
migrations are Drizzle migrations in `packages/db/drizzle` and run in
production through [`deploy.yml`](../../.github/workflows/deploy.yml) (see
[deploy.md](./deploy.md)). The first folder, `<ts>_baseline`, equals the 46
Prisma migrations (names and checksums in
`packages/db/scripts/prisma-history.ts`; L4-10 removed Prisma): production
recorded it as applied without running it
([Baseline](#baseline-l4-02-once-per-region)). Production keeps Prisma's
`_prisma_migrations` table; drizzle-kit ignores it.

## Rules

- **Expand/contract only.** Drizzle (`select()` / RQB) selects every column
  in the schema file, so a schema-file change is itself code that depends on
  its migration.
- **Migration-first hold** for any PR touching `packages/db/drizzle/**`
  (the `migration-lint` check fails without the
  `migration` label): auto-assign off on **both** Vercel projects → merge →
  `scripts/ops/pg-dump.sh` per region → approve migrate US, EU in
  `deploy.yml` → migrated (the Trigger.dev deploy follows in the same run) →
  `vercel promote` both → auto-assign on. Steps below.
- **The baseline is never edited**: CI fails on any change to it. (The GR13
  schema freeze, L4-02 to L4-10, is over.)
- **Drops in two steps**: (1) remove the column/table from the schema file +
  relations (code stops selecting it); commit the generated drop migration
  rewritten as a no-op with a comment; (2) ≥ 7 days later, a new migration
  with `DROP … IF EXISTS`, after old Trigger.dev versions have no running runs
  (max 3600 s × 3 attempts). Step 2 carries the line
  `-- requires: <step 1 folder> applied at least 7 days ago`: on us/eu,
  `status.ts` and `migrate.ts` refuse it until step 1's row in
  `drizzle.__drizzle_migrations` is that old, so both steps never run in one
  deploy.
- **Dependent app code merges only after the migration ran in both regions.**
  Payload-shape changes ship task-side first; the dependent PR merges only
  after that `deploy.yml` run is green. Tasks accept N-1 payload shapes.
- **squawk clean; every migration starts with `SET lock_timeout` +
  `SET statement_timeout`; manual pg_dump before approving.**
- **One transaction per deploy**: `migrate.ts` applies every pending
  migration in a single transaction. No `CREATE INDEX CONCURRENTLY`, no
  `BEGIN`/`COMMIT` in a migration, and an enum value added by
  `ALTER TYPE … ADD VALUE` can't be used before that transaction commits:
  use it in a later PR.

## Writing a migration

1. Change `packages/db/src/schema/schema.ts` (and `relations.ts`).
2. Generate it: `cd packages/db && bun run drizzle:generate --name <what>`
   → `drizzle/<UTC ts>_<what>/{migration.sql,snapshot.json}`.
3. Put the timeouts first, above drizzle-kit's statements (keep its
   `--> statement-breakpoint` markers):

   ```sql
   SET lock_timeout = '5s';
   SET statement_timeout = '15min';
   --> statement-breakpoint
   ```

   The Supabase pooler drops per-connection settings and the migration role
   has no defaults, so a migration brings its own: `status.ts` and
   `migrate.ts` refuse a pending migration without both SETs before any
   statement, or with `0` / `DEFAULT`.

4. `bun run db:check` against your slot's harness Postgres
   (`tooling/test-utils/README.md`). It fails when drizzle-kit has anything
   left to generate, when a migration lacks its timeouts, when a fresh
   database differs from `packages/db/test/schema.fingerprint`, or when a
   fresh database and the production path (a Prisma-built stand-in +
   baseline + later migrations) end up with different schemas. Update the
   fingerprint with `bun run db:check --write` in `packages/db`, check that
   its diff is the change you meant, and commit it with the migration.
5. Lint it like CI does:
   `npx squawk-cli@2.75.0 --config .squawk.toml packages/db/drizzle/<ts>_<what>/migration.sql`.
   [`.squawk.toml`](../../.squawk.toml) assumes the single transaction and
   turns off style rules that don't fit generated SQL; the safety rules stay.
   To accept a finding (small table, reviewed), put
   `-- squawk-ignore <rule>` above the statement with the reason on the line
   before.
6. Indexes on large tables: create them by hand first with
   `CREATE INDEX CONCURRENTLY` (outside a transaction) in both regions, then
   commit the migration as `CREATE INDEX IF NOT EXISTS` with
   `-- squawk-ignore require-concurrent-index-creation`.
7. Open the PR with the `migration` label.

A merged migration may already have run: fix it with a new migration, never
by editing it (`status.ts` fails on a recorded migration whose file changed).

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

A queued `migrate-apply` with no review request is normal while an earlier
one holds its slot. `migrate-apply (eu)` waits for this run's US job:
cancelling the run then stops the US migration mid-apply. A job also waits for
an older run's in the same `deploy-db-<region>` concurrency group: let a
running one finish, reject one still waiting for approval (as above). Only if
a `migrate-apply` job is still queued after every earlier one has finished,
and no review request appears
(`gh api repos/{owner}/{repo}/actions/runs/<id>/pending_deployments` returns
`[]`), cancel the run and rerun it: `gh run cancel <id>`, then, once the
run shows as cancelled, `gh run rerun <id>`. The review request then
appears within a minute.

## How deploy.yml runs migrations

From `packages/db`, on bun (install with `--ignore-scripts`: no lifecycle
scripts next to database credentials):

- `migrate-status (<region>)`, environment `db-<region>-status` (main only,
  no reviewers), secret `DATABASE_URL_RO`:
  `bun scripts/status.ts <region>`. Lists pending migrations and sets
  `pending_<region>`; fails on any problem below, so a bad migration stops
  before anyone is asked to approve.
- `migrate-apply (<region>)`, only when something is pending, environment
  `db-<region>-prod` (required reviewer, main only), secret `DIRECT_URL`:
  `bun scripts/migrate.ts <region>`. Same checks, then applies, then nothing
  may be pending.

Both scripts (`scripts/guard.ts`, `scripts/history.ts`):

- **URL**: the Supabase **session pooler**, port 5432 (IPv4: runners have no
  IPv6; the transaction pooler on 6543 is refused), with no query string:
  pg would apply `sslmode`, `host` and the like over the TLS config. The
  region comes from the argument, never the environment: the EU URL must
  match `EU_DATABASE_HOST_PATTERN` (`packages/utils/src/region-guard.ts`),
  the US URL must not.
- **TLS, both regions**: verified against the Supabase root CA in
  `packages/db/src/ssl.ts`, chain and host name (`verify-full`), then the
  client's own socket checked (TLS, certificate verified) before anything
  else. Not `pg_stat_ssl`: behind the pooler it shows the pooler's link to
  Postgres, which is plain on US.
  `packages/db/test/tls/run.sh` checks this on Linux with the bun version
  CI runs (docker; a local TLS server with a throwaway CA under a Supabase
  pooler name): verified connection, untrusted chain, wrong host name and a
  server without TLS refused, both scripts failing closed.
- **Timeouts**: the Supabase pooler drops startup options (`options=` on the
  URL, `PGOPTIONS`). Status: the `deploy_ro` role defaults (5 s / 60 s) are
  checked, so the owner URL fails there, and everything runs in a READ ONLY
  transaction. Apply runs as the owner role (shared with the app, so no role
  defaults): every pending migration must SET both itself (checked by
  status already); the session also SETs 10 s / 15 min as a fallback.
- **History**: the folder names in `drizzle/` against
  `drizzle.__drizzle_migrations`. Refused: a recorded migration missing from
  `drizzle/`, recorded twice, or whose `migration.sql` changed since it ran
  (sha256); a pending baseline on us/eu ("not baselined": it never runs
  there); on us/eu, a pending migration whose `-- requires:` folder is not
  recorded or not yet as old as it asks (drop step 2, rules above); a
  `-- requires:` line that can't be read or names no earlier folder; a
  history table the role can't read or that row level security hides from
  it.
- **Apply**: a session advisory lock (one run at a time),
  all pending migrations in one transaction, then the history is read again.
- **Logs**: migration names, error classes and SQLSTATE codes only. Actions
  logs are public and driver messages can name the host. For the full error,
  run the same command locally (outside CI the messages print):

  ```bash
  cd packages/db
  bun --env-file=<file with DATABASE_URL_RO> scripts/status.ts eu
  ```

Locally, `local` is the target for loopback databases (harness, your dev
database); `--dir <folder>` reads migrations from another folder (tests;
`local` only). `self-host` (`migrate.ts`, `baseline.ts`) is for self-hosted
databases, behind `bun db:deploy` and `bun db:baseline`
([drizzle.md](./drizzle.md#running-the-migration-scripts)).

## Read-only role (once per region)

```sql
CREATE ROLE deploy_ro LOGIN PASSWORD '<generated>';
GRANT CONNECT ON DATABASE postgres TO deploy_ro;
GRANT USAGE ON SCHEMA public TO deploy_ro;
GRANT SELECT ON public._prisma_migrations TO deploy_ro;
ALTER ROLE deploy_ro SET default_transaction_read_only = on;
ALTER ROLE deploy_ro SET lock_timeout = '5000';
ALTER ROLE deploy_ro SET statement_timeout = '60000';
-- where RLS is on for _prisma_migrations (US), else it sees no rows
CREATE POLICY deploy_ro_read ON public._prisma_migrations
  FOR SELECT TO deploy_ro USING (true);
```

After `baseline.ts` created schema `drizzle` (Baseline step 2), as the owner
(Supabase SQL editor):

```sql
GRANT USAGE ON SCHEMA drizzle TO deploy_ro;
GRANT SELECT ON drizzle.__drizzle_migrations TO deploy_ro;
-- only if this returns true; status.ts refuses a table RLS hides
SELECT relrowsecurity FROM pg_class WHERE oid = 'drizzle.__drizzle_migrations'::regclass;
CREATE POLICY deploy_ro_read ON drizzle.__drizzle_migrations
  FOR SELECT TO deploy_ro USING (true);
```

These grants cover `status.ts` and `fingerprint.ts`. On the Supabase pooler
the user name is `deploy_ro.<project-ref>`. Store the session-pooler URL
(port 5432, no query string) as `DATABASE_URL_RO` in `db-<region>-status`.

## Baseline (L4-02, once per region)

The production databases were built by Prisma. Before the L4-02 PR (the one
that switches `deploy.yml` to Drizzle) merges, each region gets the baseline
recorded as applied, without running it. Until then the PR can't deploy
anything: `migrate-status` fails with "not baselined".

When: at a low-traffic time, US then EU, before the PR merges. Before: the
latest `deploy.yml` run shows no pending migrations in either region; no
migration-first hold is open; no schema change merges from step 2 until the
PR merges.

From a checkout of the L4-02 branch (rebased on main), in `packages/db`, with
two env files per region outside git (`*.local`): `<ro env>` with
`DATABASE_URL_RO` (`deploy_ro`) and `<owner env>` with `DIRECT_URL` (the
migration role). Both session pooler, port 5432, no query string. Every
command below verifies TLS against the Supabase CA in both regions and
prints no host or password.

1. **Fingerprint, read-only** (also gives the server version):

   ```bash
   bun --env-file=<us ro env> scripts/fingerprint.ts us
   bun --env-file=<eu ro env> scripts/fingerprint.ts eu
   diff ~/agentset-backups/fp-us-<ts>.txt ~/agentset-backups/fp-eu-<ts>.txt
   ```

   Each prints `INFO|server_version_num`, `COUNT|`, `FP|` and `GATE|` lines
   and must end with `baseline gate: PASS`: `FP|schema …|MATCH`,
   `FP|prisma_names …|MATCH`, `GATE|prisma_history|PASS`,
   `GATE|drizzle_not_baselined|PASS`, `GATE|no_unexpected_objects|PASS`.
   US and EU may differ in `INFO|` lines only, and in the informational
   `FP|column_order`, `FP|enum_order` and `FP|rls` lines (label order and
   RLS on/off are not hashed; policies and FORCE RLS are). A Prisma attempt
   rolled back and then applied again (`PRISMA|rolled_back_then_applied|`)
   counts as applied. The files stay on your machine; the PR lists PASS/MATCH
   lines only.

   The expected values come from postgres:17 (`db:check` builds a
   Prisma-era database on the harness and checks them; the baseline SQL
   builds the same catalog as the Prisma history did). If the server major
   isn't 17 and `FP|schema` mismatches with the same hash in both regions,
   build the reference on that major:

   ```bash
   docker run -d --name agentset-fp -p 127.0.0.1:55433:5432 -e POSTGRES_PASSWORD=fp postgres:<major>-alpine
   psql postgresql://postgres:fp@127.0.0.1:55433/postgres -X -q -v ON_ERROR_STOP=1 --single-transaction -f drizzle/*_baseline/migration.sql
   psql postgresql://postgres:fp@127.0.0.1:55433/postgres -X -q -f scripts/fingerprint.sql | grep '^FP|schema'
   docker rm -f agentset-fp
   ```

   The regions' `FP|schema` hash equal to that one counts as MATCH. Otherwise
   diff the `TABLE|`/`COLUMN|` lines against the reference and stop: drift is
   fixed (or encoded in a migration) before any baseline. Any other MISMATCH
   or FAIL also stops.

2. **Per region, US then EU** (shown for US; EU: `eu` and its env files):

   ```bash
   ../../scripts/ops/pg-dump.sh us --env-file <us owner env>     # restore point
   bun --env-file=<us owner env> scripts/baseline.ts us          # baseline: recorded 20261219232249_baseline
   ```

   `baseline.ts` refuses unless the Prisma history holds exactly the 46
   names in `scripts/prisma-history.ts`, all finished, and
   `drizzle.__drizzle_migrations` is absent or empty. It creates schema
   `drizzle`, so it runs as the owner role (`DIRECT_URL`), like migrations.
   Then, as the owner, the `drizzle` grants for `deploy_ro`
   ([Read-only role](#read-only-role-once-per-region)), and verify:

   ```bash
   bun --env-file=<us ro env> scripts/status.ts us          # us: connection ok (TLS verified, …), us: no pending migrations
   bun --env-file=<us owner env> scripts/migrate.ts us      # migrate: 0 applied, 1 recorded (20261219232249_baseline)
   bun --env-file=<us ro env> scripts/fingerprint.ts us     # FP|schema …|MATCH; GATE|drizzle_not_baselined|FAIL|rows=1 is expected now
   ```

   Any other result: stop, keep the region as is (the baseline row alone
   changes nothing for Prisma or the app) and look at it before EU.

3. **Merge the PR** (no `migration` label: it changes no schema). In its
   `deploy.yml` run, `migrate-status` reports "no pending migrations" in
   both regions and `migrate-apply` is skipped. (The GR13 schema freeze
   ran from here until L4-10.)

Rollback (no DDL ran): per region
`DELETE FROM drizzle.__drizzle_migrations WHERE name = '20261219232249_baseline';`
and revert the PR.

## FK indexes (L4-11, once per region)

`20261220200854_fk_indexes` adds the indexes the `invitation.inviterId` and
`OrganizationApiKey.organizationId` foreign keys never had, as
`CREATE INDEX IF NOT EXISTS`. Create them by hand first, US then EU, before
the PR merges (step 6 of [Writing a migration](#writing-a-migration)), and
only after that region's [baseline](#baseline-l4-02-once-per-region): its
`FP|schema` gate expects the catalog without them. Use the Supabase SQL
editor (owner role) and run each statement on its own: the editor sends a
multi-statement script as one transaction, which `CONCURRENTLY` refuses.

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS "invitation_inviterId_idx" ON public."invitation" ("inviterId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OrganizationApiKey_organizationId_idx" ON public."OrganizationApiKey" ("organizationId");
-- both rows, both valid = true
SELECT c.relname, i.indisvalid AS valid
  FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
 WHERE c.relname IN ('invitation_inviterId_idx', 'OrganizationApiKey_organizationId_idx');
```

`valid = false` means the build failed and left an invalid index: run
`DROP INDEX CONCURRENTLY public."<name>";` and create it again. The
migration fails on an invalid one rather than keep it. Then release as
usual (migration-first hold): `migrate-apply` finds both indexes and
records the migration without building anything.

## Drop step 2 (L4-12)

`20261220203403_drop_connection_keyword` drops the dead `connection` table, its enums
`ConnectionStatus` and `ConnectionType`, and `namespace."keywordEnabled"`.
Step 1 (`20261220201226_drop_connection_keyword_step1`, L4-11) took them out
of `schema.ts`. Web deployments and Trigger.dev versions built before step 1
still select them and break once they are gone.

Merge it only when all of these hold:

1. Step 1 has been live in both regions for at least 7 days: migrated, and
   its deployments promoted. The migration's `-- requires:` line enforces
   the 7 days from step 1's `applied_at` per region: before that,
   `migrate-status` fails the `deploy.yml` run without applying anything.
   It can't see the promotion, so check that by hand.
2. Trigger.dev (prod, each region): no run that is queued, delayed,
   executing or waiting is on a version older than the one `deploy.yml`
   deployed with step 1. A run lasts at most 3600 s × 3 attempts, but
   delayed and waiting runs can sit longer.
3. Nothing outside the app uses these objects (Supabase views, functions,
   reports). The migration has no `CASCADE`: a dependent object fails it
   (SQLSTATE 2BP01) instead of being dropped with it.

Optional, as the owner (Supabase SQL editor), to know what goes. The rows
are in the `pg-dump.sh` restore point:

```sql
SELECT count(*) FROM public.connection;
SELECT count(*) FROM public.namespace WHERE "keywordEnabled";
```

Release with the migration-first hold, as usual. The migration takes an
ACCESS EXCLUSIVE lock on `namespace` (catalog only, no table rewrite). If a
long transaction holds that table for longer than the migration's
`lock_timeout` (5 s), it fails with SQLSTATE 55P03 and applies nothing:
re-run the failed `migrate-apply` job at a quieter moment. Then check each
region (expected: NULL, NULL, NULL, 0):

```sql
SELECT to_regclass('public.connection'),
       to_regtype('public."ConnectionStatus"'),
       to_regtype('public."ConnectionType"'),
       (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'namespace'
           AND column_name = 'keywordEnabled');
```

From now on, never roll back or promote web or Trigger.dev to a
deployment or version built before step 1. To get data back, restore it
from the restore point into a scratch database
([Restore points](#restore-points)).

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
- The migration history (schema `drizzle`, since L4-02) is not in the
  default dump; add it with `scripts/ops/pg-dump.sh us -- --schema=drizzle`.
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
