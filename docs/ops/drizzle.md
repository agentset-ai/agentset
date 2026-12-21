# Drizzle beside Prisma

Internal notes for the Prisma → Drizzle port (P4). Prisma owns
production for now: `deploy.yml` runs Prisma migrations (until L4-02) and
every runtime query goes through the Prisma client (ports start in L4-04).
The Drizzle side is checked in CI and used by tests only.

## What's in packages/db

| Path                                  | What                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `src/schema/{schema,relations,enums}` | Drizzle schema (drizzle-orm 1.0.0-rc.6, RQBv2 `defineRelations`), field and enum order as in the Prisma client            |
| `src/schema/id.ts`                    | client-side ids in the Prisma `cuid()` shape (cuid2 for new ids in L4-11)                                                 |
| `src/schema/enums.ts`                 | `@agentset/db/enums`: enum objects + types, browser-safe (no drizzle, no Prisma)                                          |
| `src/types/index.ts`                  | `@agentset/db/types`: row types (`$inferSelect`) and JSON column types, type-only                                         |
| `src/drizzle/client.ts`               | `@agentset/db/drizzle`: `createDb(pool)`, schema, helpers (`opt`, `whereOf`, `increment`, `updateOrThrow`, error helpers) |
| `src/drizzle/trigger.ts`              | `@agentset/db/drizzle-trigger`: `createTriggerDb(getPool)`, a stable proxy over the run's current pool                    |
| `src/timezone.ts`                     | `@agentset/db/timezone`: the GR11 runtime time zone check                                                                 |
| `drizzle/<ts>_baseline/`              | baseline migration = the 46 Prisma migrations; the only Drizzle migration until L4-02                                     |
| `scripts/migrate.ts`                  | applies pending Drizzle migrations (`DIRECT_URL`, `us\|eu\|local`), `lock_timeout` 10 s, `statement_timeout` 15 min       |
| `scripts/baseline.ts`                 | records the baseline as applied on a Prisma-built database (L4-02, per region)                                            |
| `scripts/guard.ts`                    | connection rules of both scripts per target (below)                                                                       |
| `scripts/fingerprint.sql`             | read-only catalog fingerprint of schema `public` plus migration-table gates                                               |
| `scripts/check.ts`                    | `bun run db:check` (G-db, CI job `db`)                                                                                    |

Importing either entry point has no side effects; nothing connects until a
caller passes a pool. The test harness template database is built with
`scripts/migrate.ts local`.

## Enums and row types outside packages/db

Since L4-03 only packages/db imports Prisma (`@prisma/*`; eslint
`@typescript-eslint/no-restricted-imports`, `dbImports` in
`tooling/eslint/base.js`): enums come from `@agentset/db/enums`, model and
JSON column types from `@agentset/db/types` (Drizzle-inferred), the zod enum
schemas from `@agentset/db/schemas`. The root `@agentset/db` keeps the Prisma
client types (`Prisma`, `PrismaClient`) for queries until their port.

Where Drizzle rows type differently from Prisma's:

- `text[]` columns (hosting access lists and example lists,
  `workflowRunsIds`) are nullable in the database: Drizzle types them
  `string[] | null`, Prisma reads NULL as `[]`. Readers coalesce with
  `?? []`, so outputs and access checks match Prisma's.
- `Webhook.triggers` is `string[]` in Drizzle, `JsonValue` in Prisma rows:
  code that takes both types it `unknown` and casts where it reads it.

## Running migrate.ts and baseline.ts

`DIRECT_URL=postgresql://... bun scripts/migrate.ts <us|eu|local>` (same for
`baseline.ts`). The target is an argument, never read from
`NEXT_PUBLIC_DEPLOYMENT_REGION`, and decides the connection rules
(`scripts/guard.ts`, the same as `scripts/ci/db-migrate.ts` for Prisma):

- `eu`: the host must be an EU region host; `us`: it must not be. Both get
  TLS verified against the Supabase root CA (`src/ssl.ts`, host name
  checked); a host without a CA there is refused. After connecting, the
  script stops unless its own socket uses TLS with a verified certificate
  (not `pg_stat_ssl`: behind the pooler that shows the pooler's link to
  Postgres, which is plain on US).
- `local` (test harness, `db:check`): loopback hosts only, no TLS.
- Every target: a `postgresql://` URL on the direct or session port (never
  the 6543 transaction pooler) and no query parameters, since pg applies
  them over the TLS config and the host (`?sslmode=`, `?host=`).

## Schema changes until L4-02

Prisma migrations stay the production authority until L4-02 baselines both
databases, so a Prisma-built database must equal "the baseline applied".
A schema change therefore regenerates the baseline instead of adding a
Drizzle migration after it (`db:check` refuses a second folder). In one PR
with the `migration` label ([migrations.md](./migrations.md)):

1. Prisma: schema + migration as before.
2. Drizzle: the same change in `src/schema/schema.ts` (and `relations.ts`),
   then delete `drizzle/<ts>_baseline/` and run
   `cd packages/db && bun run drizzle:generate --name baseline`.
3. `scripts/fingerprint.sql`: add the Prisma migration to the name list.
4. `bun run db:check` (needs the slot's harness Postgres,
   `tooling/test-utils/README.md`). It fails when `schema.ts` and the
   snapshot disagree, when anything is left to generate, or when the
   Drizzle-built schema differs from the Prisma-built one (it prints the
   differing catalog lines). Then update `EXPECTED_SCHEMA_FP` /
   `EXPECTED_PRISMA_*` in `fingerprint.sql` from the `FP|` lines it prints.

From L4-02 to L4-10 the schema is frozen (GR13): emergency DDL only,
authored in Drizzle and mirrored in `schema.prisma`; L4-02 updates this
section and `db:check` for that.

`squawk` skips only the baseline: it creates every table on an empty
database and never runs in production (L4-02 records it with
`scripts/baseline.ts`).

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
  `packages/db`; in `packages/api` and `packages/jobs` the flag stays off
  (52 and 40 type errors in code the port doesn't touch: engine, storage,
  emails, webhooks, test-utils), so ports wrap filters in `whereOf(...)`,
  which rejects any key that may hold `undefined`. Optional filters:
  `opt(value)`. The ast-grep rule `drizzle-r1-where-of` fails `lint:ast` on
  an object literal `where` in a `db.query.<table>.findMany/findFirst`
  call under `packages/api/src` and `packages/jobs/src`.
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

- web: `apps/web/src/instrumentation.ts` `register()` (Node runtime);
- jobs: `tasks.middleware("db")`, after the region guards.

Log-only for now. Once prod logs show `utc=true` in both regions it throws:
jobs in L4-06, web in L4-09.

## Connection budget

Every `pg.Pool` here uses the node-postgres default of at most 10
connections and opens them on demand. Upper bound per region:

| Process                       | Pools                                                   | Max connections            |
| ----------------------------- | ------------------------------------------------------- | -------------------------- |
| web (per Vercel instance)     | one, `src/client.ts`, `DATABASE_URL`                    | 10 × instances             |
| Trigger.dev (per running run) | one, `src/trigger.ts` (Prisma adapter), ended on waits  | 10 × concurrent runs       |
| `deploy.yml` migrate          | one client per region, session pooler (`DIRECT_URL`)    | 1                          |
| local / CI                    | harness: one pool per Vitest worker; `db:check`: one    | not production connections |

Drizzle must not add a row: `createDb(pool)` and `createTriggerDb(getPool)`
wrap the process's existing pool, and L4-04 has both ORMs share it. A second
`new Pool()` for Drizzle in the same process or run doubles that process's
share. Raise or lower `max` only together with the pooler's client limit for
the region's compute size.
