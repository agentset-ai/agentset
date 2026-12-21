# Drizzle beside Prisma

Internal notes for the Prisma → Drizzle port (P4). Since L4-02
`deploy.yml` applies Drizzle migrations ([migrations.md](./migrations.md)).
Runtime queries move over package by package (L4-04: `packages/webhooks`,
L4-05/L4-06: every Trigger.dev task, Drizzle only; L4-07: the namespace,
ingest job, document and search usage services in `packages/api`; L4-08:
the rest of `packages/api` (hosting, domains, API keys, organizations,
billing, webhooks, hosted search usage, the hosting lookups) and the web
helpers `lib/api/session.ts` and `lib/api/hosting-auth.ts`; L4-09: auth
(better-auth's Drizzle adapter), health, the Stripe webhook handlers and
the raw chat / hosted chat / hosted search routes). Since L4-09 no web
code runs Prisma; `prisma/schema` mirrors the Drizzle schema until L4-10.

## What's in packages/db

| Path                                  | What                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `src/schema/{schema,relations,enums}` | Drizzle schema (drizzle-orm 1.0.0-rc.6, RQBv2 `defineRelations`), field and enum order as in the Prisma client            |
| `src/schema/id.ts`                    | client-side ids in the Prisma `cuid()` shape (cuid2 for new ids in L4-11)                                                 |
| `src/schema/enums.ts`                 | `@agentset/db/enums`: enum objects + types, browser-safe (no drizzle, no Prisma)                                          |
| `src/types/index.ts`                  | `@agentset/db/types`: row types (`$inferSelect`) and JSON column types, type-only                                         |
| `src/drizzle/client.ts`               | `@agentset/db/drizzle`: `createDb(pool)`, schema, helpers (`opt`, `whereOf`, `increment`, `updateOrThrow`, error helpers) |
| `src/drizzle/trigger.ts`              | `@agentset/db/drizzle-trigger`: `createTriggerDb(getPool)`, a stable proxy over the run's current pool                    |
| `src/client.ts`                       | `@agentset/db/client` (web): the process's pg.Pool `pool` and Drizzle `drizzleDb` on it                                   |
| `src/trigger.ts`                      | `@agentset/db/trigger` (jobs): `createTriggerRunDb()`, Drizzle on one pool per run                                        |
| `src/timezone.ts`                     | `@agentset/db/timezone`: the GR11 runtime time zone check                                                                 |
| `drizzle/<ts>_baseline/`              | baseline migration = the 46 Prisma migrations; recorded in production by `baseline.ts`, never run there                   |
| `drizzle/<ts>_<name>/`                | later migrations (GR13: emergency DDL only until L4-10), each starting with `SET lock_timeout` + `SET statement_timeout`  |
| `scripts/status.ts`                   | pending migrations and history checks, read-only (`DATABASE_URL_RO`); `deploy.yml` `migrate-status`                       |
| `scripts/migrate.ts`                  | applies pending migrations in one transaction under an advisory lock (`DIRECT_URL`); `deploy.yml` `migrate-apply`         |
| `scripts/history.ts`                  | shared by both: `drizzle/` vs `drizzle.__drizzle_migrations` (names, hashes), timeout check                               |
| `scripts/baseline.ts`                 | records the baseline as applied on a Prisma-built database (L4-02, per region)                                            |
| `scripts/guard.ts`                    | connection rules of these scripts per target (below)                                                                      |
| `scripts/fingerprint.sql`             | read-only catalog fingerprint of schema `public` plus migration-table gates                                               |
| `scripts/fingerprint.ts`              | runs it with the script connection rules (`DATABASE_URL_RO`), output to `~/agentset-backups`                              |
| `scripts/check.ts`                    | `bun run db:check` (G-db, CI job `db`)                                                                                    |

Importing either Drizzle entry point has no side effects; nothing connects
until a caller passes a pool. The test harness template database is built
with `scripts/migrate.ts local`.

## Clients (one pool per process or run)

Web and jobs: Drizzle only (jobs since L4-06, web since L4-09).

- **web**: `@agentset/db/client` builds the pool once per process
  (`attachDatabasePool` for Vercel Fluid) and exports `pool` and
  `drizzleDb` (Drizzle on it); L4-10 renames `drizzleDb` to `db`.
  `test/integration/web-client.test.ts` checks the one pool and that the
  module exports nothing else.
- **better-auth** (`apps/web/src/lib/auth.ts`): `drizzleAdapter` from
  `@better-auth/drizzle-adapter/relations-v2` (pinned to better-auth's
  version) on `drizzleDb`, with the auth tables passed by model name. No
  `usePlural` / `camelCase` (model and field names are the schema keys),
  `advanced.database.joins` off (related rows load in separate queries, as
  with Prisma), no `transaction` (Prisma's adapter ran none either).
  Plugin fields (`session.host`, admin, organization, `user.referrerDomain`)
  are schema columns; the adapter rejects a field the table lacks.
  `apps/web/test/integration/auth.test.ts` runs the host-bound session
  flows, sign-in methods, organization hooks and admin plugin on Postgres.
- **API errors** (`packages/api/src/errors.ts`, `toApiError`): a
  `NotFoundError` (R8, a row gone between the read and the write) answers
  404 `not_found` with the generic "The requested resource was not found."
  (its own message is internal); the P2025 mapping went with Prisma
  (L4-09). A unique violation is matched on SQLSTATE 23505
  (`isUniqueViolation`, any constraint, as P2002 was) where the services
  answered 409.
- **Prisma parity in web ports**: Prisma's update with nothing to set
  leaves `updatedAt` as it is, Drizzle's `$onUpdate` always sets it, so a
  port reads the row instead of updating with empty values
  (`services/namespaces/update.ts`). Return `?? null` where callers (or the
  Redis cache, which stores anything but `null`) expect Prisma's `null`.
  Prisma's nested writes (`update({ data: { rel: { update | deleteMany,
  create } } })`) ran in one transaction and left the parent's `updatedAt`
  alone: a port runs the writes in `db.transaction` and touches the parent
  row only when its own columns change (`services/webhooks/update.ts`).
  Prisma's `equals` with `mode: "insensitive"` is an exact match:
  `{ ilike: escapeLike(x) }` (`domains/utils.ts`). Columns are listed
  (`columns: {...}`), never `select *`, wherever a table holds a secret
  (API keys, webhook secrets).
- **unit tests**: `packages/api/test/drizzle-fake.ts`
  (`createDrizzleFake`) stands in for `drizzleDb` (RQB `query` mocks plus
  insert / update / delete chains that record the rendered SQL, and
  `transaction`); write paths are also covered on Postgres in
  `test/integration`.
- **jobs**: `tasks.middleware("db")` (`packages/jobs/src/db.ts`) creates the
  run's database (`createTriggerRunDb()`); tasks get it with `getDrizzle()`.
  A pg.Pool can't be reused after `end()`, and the run ends it while it
  waits (`onWait`); the first query after the resume builds a new one. So
  `db` holds no pool: it is a proxy over the current pool, and tasks keep
  `const db = getDrizzle()` across waits. The pool also ends when the run
  fails (`try/finally`); a run that never queries opens no connection.
  Never await a wait inside a transaction: its connection belongs to the
  pool the wait ends. A Drizzle transaction has no timeout of its own (the
  Prisma run client had 7 s `maxWait` / 15 s `timeout`): set one inside it
  (`set local statement_timeout = 15000`) where it matters.
  `packages/jobs/test/integration/harness.ts` runs the tasks in-process on
  the harness Postgres the way the SDK does (schema, middleware, onWait /
  onResume around every wait and `retry.fetch` retry, onFailure, scheduled
  tasks); `duringNextWait` writes while a run waits (R8 cases). N-1
  payloads: `packages/jobs/test/fixtures`.
- **Trigger.dev bundle**: no Prisma (no `prismaExtension`; eslint bans
  `@agentset/db` and `@agentset/db/client` in `packages/jobs`), `pg`
  external (`build.external` in `trigger.config.ts`, installed in the
  image). `bun run bundle:check` in `packages/jobs` (CI `static`) bundles
  with `trigger build` (no credentials, no Trigger.dev API) and fails on
  `@prisma/*` in the bundle or its externals, or a bundled `pg`.

## Enums and row types outside packages/db

Since L4-03 only packages/db imports Prisma (`@prisma/*`; eslint
`@typescript-eslint/no-restricted-imports`, `dbImports` in
`tooling/eslint/base.js`): enums come from `@agentset/db/enums`, model and
JSON column types from `@agentset/db/types` (Drizzle-inferred), the zod enum
schemas from `@agentset/db/schemas`. The root `@agentset/db` (the Prisma
client and its types) has no importer outside packages/db since L4-09 and
goes in L4-10.

Where Drizzle rows type differently from Prisma's:

- `text[]` columns (hosting access lists and example lists,
  `workflowRunsIds`) are nullable in the database: Drizzle types them
  `string[] | null`, Prisma reads NULL as `[]`. Readers coalesce with
  `?? []`, so outputs and access checks match Prisma's.
- `Webhook.triggers` is `string[]` in Drizzle (a typed jsonb column, values
  unchecked), `JsonValue` in Prisma rows: readers cast it to
  `WebhookTrigger[]` (`orpc/mappers/webhook.ts`).

## Running the migration scripts

```bash
DIRECT_URL=postgresql://... bun scripts/migrate.ts <us|eu|local>       # baseline.ts too
DATABASE_URL_RO=postgresql://... bun scripts/status.ts <us|eu|local>   # fingerprint.ts too
```

The target is an argument, never read from `NEXT_PUBLIC_DEPLOYMENT_REGION`,
and decides the connection rules (`scripts/guard.ts`):

- `eu`: the host must be an EU region host; `us`: it must not be. Both get
  TLS verified against the Supabase root CA (`src/ssl.ts`, host name
  checked) and port 5432 (session pooler); a host without a CA there is
  refused. After connecting, the script stops unless its own socket uses
  TLS with a verified certificate (not `pg_stat_ssl`: behind the pooler that
  shows the pooler's link to Postgres, which is plain on US).
  `test/tls/run.sh` checks this on Linux.
- `local` (test harness, `db:check`, dev databases): loopback hosts only, no
  TLS.
- Every target: a `postgresql://` URL with no query parameters, since pg
  applies them over the TLS config and the host (`?sslmode=`, `?host=`).

What `status.ts` and `migrate.ts` check: [migrations.md](./migrations.md#how-deployyml-runs-migrations).

## Schema changes (GR13 freeze, L4-02 to L4-10)

Emergency DDL only. A change is a new Drizzle migration plus the same change
in `prisma/schema` (Prisma's history in `prisma/migrations` is frozen: CI
fails on any change there and on any edit of the baseline). Steps in
[migrations.md](./migrations.md#writing-a-migration); `db:check` covers both
paths:

- a fresh database (`migrate.ts`, all folders);
- the production path: the Prisma history, then `baseline.ts`, then
  `migrate.ts` for the later folders. Its schema must equal the fresh one,
  and `prisma migrate diff` must find no difference to `prisma/schema`.

`fingerprint.sql` describes the Prisma-built schema the baseline stands for
(`EXPECTED_SCHEMA_FP`), so it doesn't change with later migrations.

`squawk` skips only the baseline: it creates every table on an empty
database and never runs in production.

## Port rules (R1–R10)

Every port follows these. Breaking one throws at runtime or, worse, returns
the wrong rows without an error.

| #   | Rule                                                                                               |
| --- | -------------------------------------------------------------------------------------------------- |
| R1  | never a possibly-`undefined` value in an RQBv2 `where` (it throws): `opt(x)` / `EmptyFilter`       |
| R2  | equality on Dates, arrays, JSON uses `{ eq: v }`, never the shorthand (a Date shorthand is dropped) |
| R3  | `null` → `{ isNull: true }`; `{ not: null }` → `{ isNotNull: true }`                               |
| R4  | never `AND: []` / `OR: []`: `arr.length ? { OR: arr } : EmptyFilter`                               |
| R5  | relation existence `rel: true` / `false`, not `rel: {}`                                            |
| R6  | core API: no `eq(col, maybeUndefined)`                                                             |
| R7  | TZ=UTC everywhere; no raw `Date` inside an `sql` template; `db.execute` timestamps parse in the process zone |
| R8  | update/delete that relied on P2025 → `.returning({ id })` + `NotFoundError` on `[]`                |
| R9  | RQBv2 `where` objects only; SQL via `RAW: (t) => sql…` using the callback's `t`                    |
| R10 | CI integration runs in `TZ=Africa/Cairo` and `TZ=UTC`                                              |

Enforced by:

- **R1** (no `undefined` in a `where`): `exactOptionalPropertyTypes` in
  `packages/db`, `packages/webhooks` and `packages/stripe`; in
  `packages/api` and `packages/jobs` the flag stays off (56 and 36 type
  errors, mostly in code the port doesn't touch: engine, storage, emails,
  test-utils, routers, tasks), so ports wrap filters in `whereOf(...)`, which
  rejects any key that may hold `undefined`. Optional filters:
  `opt(value)`. Two ast-grep rules fail `lint:ast` under
  `packages/api/src` and `packages/jobs/src`: `drizzle-r1-where-of` on any
  `where` in a `<db>.query.<table>.findMany/findFirst` call that is not
  `whereOf(...)` or `EmptyFilter` (object literals, ternaries, `a ?? b`,
  `where: filter`, `{ where }`: write `whereOf(c ? { a } : { b })`,
  `whereOf(filter)`), and `drizzle-r1-query-alias` on RQB calls the first
  rule can't see (an aliased `db.query` or `db.query.<table>`, a query
  object or method passed around, options not written inline).
- **R2** (Date shorthand dropped) and **R8** (no P2025): ast-grep rules
  `drizzle-r2-date-shorthand` and `drizzle-r8-returning`
  (`scripts/ast-grep/`, `bun run lint:ast`, part of `ci:static`). An
  intended exception needs `// ast-grep-ignore: <rule-id>` and the reason.
- **R7 / R10**: `packages/db/test/integration` runs in UTC and
  Africa/Cairo in CI (as `test:integration`); runtimes log their zone (below).

## Runtime time zone (GR11)

`checkRuntimeTimezone(entry)` logs once per process
`[tz] <entry>: zone=<IANA> offset=<minutes> utc=<bool>`: info in UTC, warn
otherwise. It compares offsets (January, July, now), never `process.env.TZ`
(Lambda sets `:UTC`). Called at entry only, never at module load:

- web: `apps/web/src/server.ts`, on the first request;
- jobs: `tasks.middleware("db")`, after the region guards.

Log-only for now, web and jobs alike (L4-06 and L4-09 kept it so). Each
throws once prod logs show `utc=true` for that entry in both regions.

## Connection budget

Every `pg.Pool` here uses the node-postgres default of at most 10
connections and opens them on demand. Upper bound per region:

| Process                       | Pools                                                                     | Max connections            |
| ----------------------------- | ------------------------------------------------------------------------- | -------------------------- |
| web (per Vercel instance)     | one, `src/client.ts`, `DATABASE_URL`, Drizzle                             | 10 × instances             |
| Trigger.dev (per running run) | one, `src/trigger.ts`, Drizzle, ended on waits and at run end             | 10 × concurrent runs       |
| `deploy.yml` migrate          | one client per job, session pooler (`DATABASE_URL_RO`, then `DIRECT_URL`) | 1                          |
| local / CI                    | harness: one pool per Vitest worker; `db:check`: one                      | not production connections |

Drizzle adds no row: `createDb(pool)` and `createTriggerDb(getPool)` wrap
the process's or run's pool. A second
`new Pool()` for Drizzle in the same process or run doubles that process's
share. Raise or lower `max` only together with the pooler's client limit
for the region's compute size.
