# @agentset/test-utils

Integration harness: real Postgres 17 + Redis 7 (+ serverless-redis-http for
the Upstash REST client) in Docker, a template database cloned per Vitest
worker, seed factories and deterministic fakes for every external service.

## Run

```sh
source tooling/test-utils/scripts/wt-env.sh a   # slot a|b|c, one per worktree
docker compose -f tooling/test-utils/compose.yml up -d --wait
bun run test:integration                         # from the repo root
TZ=Africa/Cairo bun run test:integration         # CI runs UTC and Cairo
bun run test:contract                            # replay API goldens
bun run test:authz                               # G-authz (packages/api)
```

Slots use separate compose projects and ports (PG 25132/25232/25332, Redis
26179/…, SRH 27180/…), so worktrees can run the suites at the same time. The
ports stay below 32768, outside the Linux and macOS ephemeral ranges, so an
outgoing connection never holds one. The template database
(`agentset_template_<slot>`) is rebuilt with the Drizzle migrator
(`packages/db/scripts/migrate.ts`) only when `packages/db/drizzle`
changes. `bun run db:check` (G-db) checks its schema against
`packages/db/test/schema.fingerprint`.

## Pieces

- `vitest/global-setup` checks the services and builds the template.
- `vitest/setup` gives each worker its own database and Redis logical DB
  (SRH token `srh_test_w<n>`), and a synthetic env (`env.ts`).
- `region.ts` `importForRegion(region, load, { env: "harness" })` loads code
  as the US or EU deployment runs it (EU env passes the region guard).
- `seed.ts` factories for the 15 schema tables (plain SQL, deterministic ids).
- `fakes/` Trigger task recorder, `@vercel/functions` (waitUntil drain,
  runtime cache with Vercel's JSON round trip), in-memory Upstash Redis for
  unit tests of the API cache (`createFakeRedis`), PostHog sink, in-memory
  S3 (presigning stays real), Turbopuffer/Pinecone vector store,
  embedding/rerank models, Stripe, Resend, Vercel domains API, Tinybird.
  `installFakes()` before importing the code under test; unexpected
  outbound fetches are recorded and fail.
