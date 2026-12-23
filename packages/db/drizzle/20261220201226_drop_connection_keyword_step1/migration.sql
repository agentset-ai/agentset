SET lock_timeout = '5s';
SET statement_timeout = '15min';
--> statement-breakpoint
-- L4-11, drop step 1 of 2 (GR7, docs/ops/migrations.md): intentionally runs
-- nothing. schema.ts no longer has the dead `connection` table, its enums or
-- namespace."keywordEnabled", so code built from here never selects them
-- (this folder's snapshot.json records that), but web deployments and
-- Trigger.dev versions built before it still do. drizzle-kit generated:
--
--   DROP TABLE "connection";
--   ALTER TABLE "namespace" DROP COLUMN "keywordEnabled";
--   DROP TYPE "ConnectionStatus";
--   DROP TYPE "ConnectionType";
--
-- Step 2 (L4-12), at least 7 days after this is live in both regions and once
-- no run on an older Trigger.dev version is left, is a custom migration with
-- the same statements as DROP ... IF EXISTS.
