-- agentset schema fingerprint (READ-ONLY).
--
-- Proves a database has exactly the schema the Prisma migrations built (and
-- therefore what drizzle/<ts>_baseline/migration.sql creates) BEFORE its
-- Drizzle baseline row is recorded (scripts/baseline.ts, L4-02). Also run by
-- `bun run db:check` (G-db) on a Drizzle-built scratch database (its catalog
-- lines = packages/db/test/schema.fingerprint) and on a stand-in for a
-- Prisma-built one (the baseline SQL plus Prisma's history rows).
--
-- Usage (psql >= 10; use the DIRECT/session URL, not the 6543 tx pooler):
--   psql "$DIRECT_URL" -X -q -v ON_ERROR_STOP=1 -f fingerprint.sql -o fp.us.txt
--   psql "$EU_DIRECT_URL" -X -q -v ON_ERROR_STOP=1 -f fingerprint.sql -o fp.eu.txt
--   diff fp.us.txt fp.eu.txt; grep -E '^(GATE|FP)\|' fp.us.txt fp.eu.txt
-- Outputs stay local (they name the database and its extensions).
--
-- Safety: everything runs inside BEGIN READ ONLY ... ROLLBACK with short
-- statement/lock timeouts and search_path=pg_catalog (forces schema-qualified,
-- deterministic deparse output). It reads only pg_catalog plus
-- public._prisma_migrations / drizzle.__drizzle_migrations (if present and
-- readable).
-- No CREATE/INSERT/UPDATE/DDL. Takes only AccessShareLock on the two
-- migration tables.
--
-- Not hashed, reported as FP lines: column order, enum label order (a
-- production "DocumentStatus" order differs from the Prisma history's; ALTER
-- TYPE can't reorder labels) and how many tables have RLS on (Supabase's
-- toggle). Policies and FORCE RLS stay in the hash, and a Prisma attempt
-- rolled back and then applied again counts as applied.
--
-- Expected values: the database the 46 Prisma migrations built, on
-- postgres:17 (the harness and CI image); fixed, since Prisma's history and
-- the baseline never change (later migrations don't move them). Override
-- per run with `-v EXPECTED_SCHEMA_FP=<md5>` (etc.), e.g. for another PG
-- major.
--   FP|schema       = 16 tables, 193 cols, 33 constraints, 17 FKs, 52 indexes, 6 enums
--   FP|prisma_names = 46 names (the VALUES list below = scripts/prisma-history.ts)
\set QUIET on
\pset format unaligned
\pset tuples_only on
\pset footer off
\pset pager off

\if :{?EXPECTED_SCHEMA_FP}
\else
\set EXPECTED_SCHEMA_FP '3a4cba412ae53f319f39908cc85f7bb2'
\endif
\if :{?EXPECTED_PRISMA_NAMES_FP}
\else
\set EXPECTED_PRISMA_NAMES_FP '8d2b7702c1fc6104ae1eb10b900ca0a3'
\endif
\if :{?EXPECTED_PRISMA_CHECKSUM_FP}
\else
\set EXPECTED_PRISMA_CHECKSUM_FP '1afea7ac36e97006ddc5341609403604'
\endif

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '3s';
SET LOCAL idle_in_transaction_session_timeout = '60s';
SET LOCAL search_path = pg_catalog;

-- ---------------------------------------------------------------- INFO (not hashed)
SELECT 'INFO|server_version_num|' || current_setting('server_version_num');
SELECT 'INFO|database|' || current_database();
SELECT 'INFO|timezone|' || current_setting('TimeZone')
       || CASE WHEN current_setting('TimeZone') IN ('UTC', 'Etc/UTC') THEN '' ELSE '|WARN_NOT_UTC' END;
SELECT 'INFO|collate|' || datcollate || '|ctype|' || datctype || '|encoding|' || pg_encoding_to_char(encoding)
FROM pg_database WHERE datname = current_database();
SELECT 'INFO|schema|' || nspname FROM pg_namespace
WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' ORDER BY 1;
SELECT 'INFO|extension|' || e.extname || '|' || e.extversion || '|' || n.nspname
FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace ORDER BY 1;

-- ---------------------------------------------------------------- SCHEMA (hashed)
WITH
pub AS (SELECT oid FROM pg_namespace WHERE nspname = 'public'),
rel AS (
  SELECT c.oid, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity,
         c.relpersistence, c.relispartition
  FROM pg_class c
  WHERE c.relnamespace = (SELECT oid FROM pub)
    AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
    AND c.relname <> '_prisma_migrations'
    AND c.relname NOT LIKE '\_prisma\_migrations\_%'
),
lines AS (
  -- tables / views / sequences (+ FORCE RLS; RLS on/off is FP|rls below)
  SELECT 'TABLE|' || quote_ident(relname) || '|kind=' || relkind::text
         || '|forcerls=' || relforcerowsecurity || '|persistence=' || relpersistence::text
         || '|partition=' || relispartition AS line
  FROM rel
  UNION ALL
  -- columns: type, nullability, default, identity, generated, explicit collation
  SELECT 'COLUMN|' || quote_ident(r.relname) || '.' || quote_ident(a.attname)
         || '|' || format_type(a.atttypid, a.atttypmod)
         || '|notnull=' || a.attnotnull
         || '|default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '')
         || '|identity=' || a.attidentity::text
         || '|generated=' || a.attgenerated::text
         || '|collation=' || CASE WHEN a.attcollation <> 0 AND a.attcollation <> t.typcollation
                                  THEN (SELECT collname FROM pg_collation WHERE oid = a.attcollation) ELSE '' END
  FROM rel r
  JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
  JOIN pg_type t ON t.oid = a.atttypid
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE r.relkind IN ('r', 'p', 'v', 'm', 'f')
  UNION ALL
  -- constraints: PK, UNIQUE, FK (incl. ON UPDATE/DELETE), CHECK, EXCLUDE
  SELECT 'CONSTRAINT|' || quote_ident(r.relname) || '|' || quote_ident(co.conname)
         || '|type=' || co.contype::text || '|' || pg_get_constraintdef(co.oid, true)
         || '|deferrable=' || co.condeferrable || '|deferred=' || co.condeferred
         || '|validated=' || co.convalidated
  FROM pg_constraint co JOIN rel r ON r.oid = co.conrelid
  UNION ALL
  -- FK detail (redundant with CONSTRAINT, explicit for reviewers)
  SELECT 'FK|' || quote_ident(r.relname) || '.' || quote_ident(co.conname)
         || '|cols=' || (SELECT string_agg(quote_ident(a.attname), ',' ORDER BY k.ord)
                         FROM unnest(co.conkey) WITH ORDINALITY k(attnum, ord)
                         JOIN pg_attribute a ON a.attrelid = co.conrelid AND a.attnum = k.attnum)
         || '|ref=' || quote_ident(fr.relname) || '('
         || (SELECT string_agg(quote_ident(a.attname), ',' ORDER BY k.ord)
             FROM unnest(co.confkey) WITH ORDINALITY k(attnum, ord)
             JOIN pg_attribute a ON a.attrelid = co.confrelid AND a.attnum = k.attnum) || ')'
         || '|on_update=' || co.confupdtype::text || '|on_delete=' || co.confdeltype::text
         || '|match=' || co.confmatchtype::text
  FROM pg_constraint co JOIN rel r ON r.oid = co.conrelid JOIN pg_class fr ON fr.oid = co.confrelid
  WHERE co.contype = 'f'
  UNION ALL
  -- indexes (incl. those backing PK/UNIQUE constraints); invalid = failed CONCURRENTLY build
  SELECT 'INDEX|' || quote_ident(r.relname) || '|' || quote_ident(ic.relname)
         || '|' || pg_get_indexdef(i.indexrelid)
         || '|unique=' || i.indisunique || '|primary=' || i.indisprimary
         || '|valid=' || i.indisvalid || '|ready=' || i.indisready
  FROM pg_index i JOIN rel r ON r.oid = i.indrelid JOIN pg_class ic ON ic.oid = i.indexrelid
  UNION ALL
  -- enum labels, sorted (physical order: FP|enum_order below)
  SELECT 'ENUM|' || quote_ident(t.typname) || '|'
         || string_agg(e.enumlabel, ',' ORDER BY e.enumlabel COLLATE "C")
  FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
  WHERE t.typnamespace = (SELECT oid FROM pub)
  GROUP BY t.typname
  UNION ALL
  -- any other user-defined types in public (domains, composites, ranges); expected: none
  SELECT 'TYPE|' || quote_ident(t.typname) || '|typtype=' || t.typtype::text
  FROM pg_type t
  WHERE t.typnamespace = (SELECT oid FROM pub)
    AND t.typtype IN ('d', 'c', 'r', 'm')
    AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = t.typrelid AND c.relkind <> 'c')
  UNION ALL
  -- functions/procedures in public; expected: none
  SELECT 'FUNCTION|' || quote_ident(p.proname) || '(' || pg_get_function_identity_arguments(p.oid) || ')'
         || '|kind=' || p.prokind::text
  FROM pg_proc p
  WHERE p.pronamespace = (SELECT oid FROM pub)
    AND NOT EXISTS (SELECT 1 FROM pg_depend dep WHERE dep.objid = p.oid AND dep.deptype = 'e')
  UNION ALL
  -- user triggers on public tables; expected: none
  SELECT 'TRIGGER|' || quote_ident(r.relname) || '|' || quote_ident(tg.tgname)
         || '|' || pg_get_triggerdef(tg.oid, true) || '|enabled=' || tg.tgenabled::text
  FROM pg_trigger tg JOIN rel r ON r.oid = tg.tgrelid
  WHERE NOT tg.tgisinternal
  UNION ALL
  -- RLS policies on public tables; expected: none
  SELECT 'POLICY|' || quote_ident(r.relname) || '|' || quote_ident(po.polname)
         || '|cmd=' || po.polcmd::text || '|permissive=' || po.polpermissive
         || '|using=' || coalesce(pg_get_expr(po.polqual, po.polrelid), '')
         || '|check=' || coalesce(pg_get_expr(po.polwithcheck, po.polrelid), '')
  FROM pg_policy po JOIN rel r ON r.oid = po.polrelid
  UNION ALL
  -- rewrite rules other than view _RETURN; expected: none
  SELECT 'RULE|' || quote_ident(r.relname) || '|' || quote_ident(ru.rulename)
  FROM pg_rewrite ru JOIN rel r ON r.oid = ru.ev_class
  WHERE ru.rulename <> '_RETURN'
)
SELECT line FROM (
  SELECT 1 AS ord, line FROM lines
  UNION ALL
  SELECT 2, 'COUNT|tables=' || count(*) FILTER (WHERE line LIKE 'TABLE|%')
            || '|columns=' || count(*) FILTER (WHERE line LIKE 'COLUMN|%')
            || '|constraints=' || count(*) FILTER (WHERE line LIKE 'CONSTRAINT|%')
            || '|fks=' || count(*) FILTER (WHERE line LIKE 'FK|%')
            || '|indexes=' || count(*) FILTER (WHERE line LIKE 'INDEX|%')
            || '|enums=' || count(*) FILTER (WHERE line LIKE 'ENUM|%')
            || '|other=' || count(*) FILTER (WHERE line ~ '^(TYPE|FUNCTION|TRIGGER|POLICY|RULE)\|')
  FROM lines
  UNION ALL
  SELECT 3, 'FP|schema|' || md5(string_agg(line, E'\n' ORDER BY line COLLATE "C"))
            || '|expected=' || :'EXPECTED_SCHEMA_FP'
            || '|' || CASE WHEN md5(string_agg(line, E'\n' ORDER BY line COLLATE "C")) = :'EXPECTED_SCHEMA_FP'
                           THEN 'MATCH' ELSE 'MISMATCH' END
  FROM lines
) x
ORDER BY ord, line COLLATE "C";

-- column physical order (hashed separately; informational: drizzle-kit ignores order,
-- but US and EU should still agree)
SELECT 'FP|column_order|' || md5(string_agg(x, E'\n' ORDER BY x COLLATE "C"))
FROM (
  SELECT quote_ident(c.relname) || '|' || string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum) AS x
  FROM pg_class c
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
    AND c.relname <> '_prisma_migrations'
  GROUP BY c.relname
) s;

-- enum label physical order (informational, like column order)
SELECT 'FP|enum_order|' || md5(string_agg(x, E'\n' ORDER BY x COLLATE "C"))
FROM (
  SELECT quote_ident(t.typname) || '|' || string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS x
  FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
  WHERE t.typnamespace = 'public'::regnamespace
  GROUP BY t.typname
) s;

-- RLS on/off per table (informational; policies and FORCE RLS are hashed)
SELECT 'FP|rls|on=' || count(*) FILTER (WHERE c.relrowsecurity)
       || '|off=' || count(*) FILTER (WHERE NOT c.relrowsecurity)
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  AND c.relname <> '_prisma_migrations'
  AND c.relname NOT LIKE '\_prisma\_migrations\_%';

-- ---------------------------------------------------------------- PRISMA history (gate)
SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS has_prisma \gset
\if :has_prisma
WITH expected(name) AS (VALUES
  ('20250307122943_init'), ('20250310045105_add_connection_and_ingest_job'),
  ('20250312104501_add_unique_index_on_member'), ('20250315174226_add_documents'),
  ('20250315174239_set_default_to_backlog'), ('20250316032227_add_document_source'),
  ('20250316045235_add_document_config'), ('20250316210041_remove_document_config'),
  ('20250318062531_add_new_document_statuses'), ('20250318174206_add_workflow_runs_ids'),
  ('20250318175749_add_new_ingest_job_statuses'), ('20250413055012_add_limits_and_plans'),
  ('20250413055328_make_org_slug_required'), ('20250415132849_add_org_status'),
  ('20250417012112_add_namespace_stats'), ('20250508120855_make_namespace_slug_unique_per_org'),
  ('20250510124827_add_total_playground_usage'), ('20250511114002_add_admin_plugin'),
  ('20250519182339_add_hosting_and_domains'), ('20250520090436_add_citation_path'),
  ('20250531150419_add_example_search_queries'), ('20250602173557_add_allowed_emails'),
  ('20250602185051_add_user_referrer_domain'), ('20250606181003_add_keyword_enabled'),
  ('20250608125624_add_hosting_details'), ('20250613025639_add_search_enabled_in_hosting'),
  ('20250617040759_change_total_pages_to_float'), ('20250617050425_change_document_total_pages_to_float'),
  ('20250716163649_add_namespace_status'), ('20250717182735_add_ingest_job_name'),
  ('20250717183951_add_document_config'), ('20250828060335_add_indexes'),
  ('20250916001032_update_indicies_and_add_namespace_id_to_document'), ('20250928061526_add_namespace_id_index'),
  ('20250928070747_optimize_document_and_job_indices'), ('20251011221832_add_hosting_reranker_and_llm_config'),
  ('20251105131102_add_hosting_top_k'), ('20251202045758_update_auth_schema'),
  ('20251217114344_open_graph_cols'), ('20260118061102_webhooks'),
  ('20260118131244_add_webhook_enabled'), ('20260119052134_make_namespace_id_required'),
  ('20260208232321_add_member_user_id_idx'), ('20260211215619_add_demo_id'),
  ('20260701201325_add_org_deleted_pages'), ('20261219120000_add_session_host')
),
applied AS (
  SELECT migration_name, checksum
  FROM public._prisma_migrations
  WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
),
problems AS (
  SELECT 'PRISMA|missing|' || e.name AS line FROM expected e
  WHERE NOT EXISTS (SELECT 1 FROM applied a WHERE a.migration_name = e.name)
  UNION ALL
  SELECT 'PRISMA|unexpected|' || a.migration_name FROM applied a
  WHERE NOT EXISTS (SELECT 1 FROM expected e WHERE e.name = a.migration_name)
  UNION ALL
  -- unfinished, or rolled back and never applied again (`prisma migrate
  -- resolve --rolled-back` then a successful deploy leaves both rows)
  SELECT 'PRISMA|unfinished_or_rolled_back|' || m.migration_name
         || '|finished=' || (m.finished_at IS NOT NULL) || '|rolled_back=' || (m.rolled_back_at IS NOT NULL)
         || '|logs=' || left(coalesce(regexp_replace(m.logs, '\s+', ' ', 'g'), ''), 200)
  FROM public._prisma_migrations m
  WHERE (m.finished_at IS NULL AND m.rolled_back_at IS NULL)
     OR (m.rolled_back_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM applied a WHERE a.migration_name = m.migration_name))
  UNION ALL
  SELECT 'PRISMA|duplicate_applied|' || migration_name || '|n=' || count(*)
  FROM applied GROUP BY migration_name HAVING count(*) > 1
)
SELECT line FROM (
  SELECT 1 AS ord, line FROM problems
  UNION ALL
  SELECT 2, 'PRISMA|applied|' || migration_name || '|' || checksum FROM applied
  UNION ALL
  SELECT 2, 'PRISMA|rolled_back_then_applied|' || m.migration_name
  FROM public._prisma_migrations m
  WHERE m.rolled_back_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM applied a WHERE a.migration_name = m.migration_name)
  UNION ALL
  SELECT 3, 'FP|prisma_names|' || md5(string_agg(migration_name, E'\n' ORDER BY migration_name COLLATE "C"))
            || '|n=' || count(*)
            || '|expected=' || :'EXPECTED_PRISMA_NAMES_FP' || '|'
            || CASE WHEN md5(string_agg(migration_name, E'\n' ORDER BY migration_name COLLATE "C")) = :'EXPECTED_PRISMA_NAMES_FP'
                    THEN 'MATCH' ELSE 'MISMATCH' END
  FROM applied
  UNION ALL
  SELECT 4, 'FP|prisma_checksums|' || md5(string_agg(migration_name || ':' || checksum, E'\n' ORDER BY migration_name COLLATE "C"))
            || '|expected=' || :'EXPECTED_PRISMA_CHECKSUM_FP' || '|'
            || CASE WHEN md5(string_agg(migration_name || ':' || checksum, E'\n' ORDER BY migration_name COLLATE "C")) = :'EXPECTED_PRISMA_CHECKSUM_FP'
                    THEN 'MATCH' ELSE 'MISMATCH (informational: line-ending/edit drift of migration.sql files)' END
  FROM applied
  UNION ALL
  SELECT 5, 'GATE|prisma_history|' || CASE WHEN (SELECT count(*) FROM problems) = 0 THEN 'PASS' ELSE 'FAIL' END
) x ORDER BY ord, line COLLATE "C";
\else
SELECT 'GATE|prisma_history|FAIL|public._prisma_migrations not found';
\endif

-- ---------------------------------------------------------------- DRIZZLE state (gate)
-- migrate({ init: true }) refuses if drizzle.__drizzle_migrations has rows; a
-- pre-existing table with rows means someone already baselined this region.
-- Looked up through pg_class: to_regclass('drizzle.…') fails for a role
-- without USAGE on the schema (the read-only role before its L4-02 grants).
SELECT c.oid IS NOT NULL AS has_drizzle,
       coalesce(has_schema_privilege(n.oid, 'USAGE') AND has_table_privilege(c.oid, 'SELECT'), false) AS can_read_drizzle
FROM (SELECT) AS one
LEFT JOIN pg_namespace n ON n.nspname = 'drizzle'
LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = '__drizzle_migrations' \gset
\if :has_drizzle
\if :can_read_drizzle
SELECT 'DRIZZLE|row|' || coalesce(name, '<null-name>') || '|' || hash || '|' || coalesce(created_at::text, '')
FROM drizzle.__drizzle_migrations ORDER BY id;
SELECT 'GATE|drizzle_not_baselined|' || CASE WHEN count(*) = 0 THEN 'PASS (table exists, empty)' ELSE 'FAIL|rows=' || count(*) END
FROM drizzle.__drizzle_migrations;
\else
SELECT 'GATE|drizzle_not_baselined|FAIL|drizzle.__drizzle_migrations exists, this role cannot read it';
\endif
\else
SELECT 'GATE|drizzle_not_baselined|PASS (no drizzle.__drizzle_migrations)';
\endif

-- ---------------------------------------------------------------- overall schema gate
-- Over the hashed relations: _prisma_migrations is left out like above (US
-- has RLS on it with a SELECT policy for the read-only role); its RLS state
-- is reported as INFO.
SELECT 'INFO|prisma_migrations|rls=' || c.relrowsecurity
       || '|policies=' || (SELECT count(*) FROM pg_policy po WHERE po.polrelid = c.oid)
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relname = '_prisma_migrations';

WITH
rel AS (
  SELECT c.oid, c.relkind, c.relrowsecurity
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relname <> '_prisma_migrations'
    AND c.relname NOT LIKE '\_prisma\_migrations\_%'
)
SELECT 'GATE|no_unexpected_objects|'
       || CASE WHEN
            (SELECT count(*) FROM pg_trigger tg JOIN rel r ON r.oid = tg.tgrelid
               WHERE NOT tg.tgisinternal) = 0
        AND (SELECT count(*) FROM pg_policy po JOIN rel r ON r.oid = po.polrelid) = 0
        AND (SELECT count(*) FROM pg_index i JOIN rel r ON r.oid = i.indrelid
               WHERE NOT i.indisvalid) = 0
       THEN 'PASS' ELSE 'FAIL (triggers/policies/invalid indexes present; see lines above)' END;

ROLLBACK;
