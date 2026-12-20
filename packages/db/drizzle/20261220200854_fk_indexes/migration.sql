SET lock_timeout = '5s';
SET statement_timeout = '15min';
--> statement-breakpoint
-- L4-11: indexes for the two foreign keys that had none. In production both
-- exist before this runs: created by hand in each region with
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS "<name>" ON public."<table>" ("<column>");
-- (outside a transaction, no write lock; docs/ops/migrations.md), so the
-- statements below find them and do nothing. On a fresh database they build
-- the indexes inside migrate.ts's single transaction.
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "invitation_inviterId_idx" ON "invitation" ("inviterId");--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "OrganizationApiKey_organizationId_idx" ON "OrganizationApiKey" ("organizationId");--> statement-breakpoint
-- A CREATE INDEX CONCURRENTLY that failed leaves an invalid index under the
-- same name, which IF NOT EXISTS would keep: fail instead (drop it with
-- DROP INDEX CONCURRENTLY and create it again).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_index i
     WHERE NOT i.indisvalid
       AND i.indexrelid IN (
         'public."invitation_inviterId_idx"'::regclass,
         'public."OrganizationApiKey_organizationId_idx"'::regclass
       )
  ) THEN
    RAISE EXCEPTION 'invalid index from CREATE INDEX CONCURRENTLY: drop it and create it again (docs/ops/migrations.md)';
  END IF;
END $$;
