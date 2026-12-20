SET lock_timeout = '5s';
SET statement_timeout = '15min';
--> statement-breakpoint
-- L4-12, drop step 2 of 2 (GR7, docs/ops/migrations.md#drop-step-2-l4-12):
-- drops what step 1 (20261220201226_drop_connection_keyword_step1) took out
-- of schema.ts. Release it only once step 1 has been live in both regions for
-- at least 7 days and no run on a Trigger.dev version built before step 1 is
-- left: those still select these. IF EXISTS, so a database that no longer has
-- them applies this as a no-op. No CASCADE: if anything else came to depend on
-- them, the deploy fails instead of dropping that too. status.ts and
-- migrate.ts hold it on us/eu until step 1's row is 7 days old:
-- requires: 20261220201226_drop_connection_keyword_step1 applied at least 7 days ago
--
-- The squawk-ignores below: code built since step 1 no longer reads these.
-- squawk-ignore ban-drop-table
DROP TABLE IF EXISTS "connection";--> statement-breakpoint
-- squawk-ignore ban-drop-column
ALTER TABLE "namespace" DROP COLUMN IF EXISTS "keywordEnabled";--> statement-breakpoint
-- only the dropped table's columns used these enums
-- squawk-ignore ban-drop-type
DROP TYPE IF EXISTS "ConnectionStatus";--> statement-breakpoint
-- squawk-ignore ban-drop-type
DROP TYPE IF EXISTS "ConnectionType";
