-- Read-only fail-closed checks before running any pending migrations.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT current_database() = :'expected_db'
 AND EXISTS (SELECT 1 FROM pg_roles app, pg_roles worker
 WHERE app.rolname=:'app_role' AND worker.rolname=:'purge_role'
 AND app.oid <> worker.oid AND app.rolcanlogin AND worker.rolcanlogin
 AND NOT (app.rolsuper OR app.rolbypassrls OR app.rolcreaterole OR app.rolcreatedb)
 AND NOT (worker.rolsuper OR worker.rolbypassrls OR worker.rolcreaterole OR worker.rolcreatedb)
 AND NOT pg_has_role(app.oid,worker.oid,'MEMBER') AND NOT pg_has_role(worker.oid,app.oid,'MEMBER')
 AND NOT EXISTS (
   SELECT 1 FROM pg_roles elevated
   WHERE (elevated.rolsuper OR elevated.rolbypassrls OR elevated.rolcreaterole OR elevated.rolcreatedb)
   AND (pg_has_role(app.oid,elevated.oid,'MEMBER') OR pg_has_role(worker.oid,elevated.oid,'MEMBER'))
 )
 AND NOT EXISTS (
   SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname IN ('schools','_prisma_migrations')
   AND (pg_has_role(app.oid,c.relowner,'MEMBER') OR pg_has_role(worker.oid,c.relowner,'MEMBER'))
 )
 AND has_schema_privilege(app.oid,'public','USAGE')
 AND has_schema_privilege(worker.oid,'public','USAGE')
 AND NOT has_table_privilege(app.oid,'public.schools','DELETE,TRUNCATE')
 AND has_table_privilege(worker.oid,'public.schools','DELETE')
 ) AS valid \gset
\if :valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Restricted runtime/purge role, schema, or target preflight failed'; END $$;
\endif
SELECT NOT EXISTS (
 SELECT 1 FROM public._prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL
) AS migrations_clean \gset
\if :migrations_clean
\else
DO $$ BEGIN RAISE EXCEPTION 'Unfinished migration must be investigated before release'; END $$;
\endif
ROLLBACK;
