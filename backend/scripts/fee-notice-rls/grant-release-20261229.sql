-- Post-migration privileges for the 2026-12-29 release. Run only as the schema
-- owner on the explicitly selected, verified database. The caller supplies
-- existing app/purge roles and the expected database; never provision roles here.
-- Does not alter RLS, role membership, credentials, or existing data.
\set ON_ERROR_STOP on
BEGIN;

SELECT current_database() = :'expected_db' AND EXISTS (
  SELECT 1
  FROM pg_roles app, pg_roles worker
  WHERE app.rolname = :'app_role' AND worker.rolname = :'purge_role'
    AND app.oid <> worker.oid
    AND app.rolcanlogin AND worker.rolcanlogin
    AND NOT (app.rolsuper OR app.rolbypassrls OR app.rolcreaterole)
    AND NOT (worker.rolsuper OR worker.rolbypassrls OR worker.rolcreaterole)
    AND NOT pg_has_role(app.oid, worker.oid, 'MEMBER')
    AND NOT pg_has_role(worker.oid, app.oid, 'MEMBER')
    AND NOT EXISTS (
      SELECT 1 FROM pg_roles elevated
      WHERE (elevated.rolsuper OR elevated.rolbypassrls OR elevated.rolcreaterole)
        AND (pg_has_role(app.oid, elevated.oid, 'MEMBER') OR pg_has_role(worker.oid, elevated.oid, 'MEMBER'))
    )
    AND NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN (
        'schools','subscription_plan_configs','school_subscriptions','subscription_events',
        'subscription_reminders','staff_email_actions','parent_portal_config',
        'parent_payment_proofs','parent_report_overrides'
      ) AND (pg_has_role(app.oid, c.relowner, 'MEMBER') OR pg_has_role(worker.oid, c.relowner, 'MEMBER'))
    )
) AS target_valid \gset
\if :target_valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Unexpected database or non-restricted runtime roles; no changes made'; END $$;
\endif

SELECT (
  SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname IN ('parent_payment_proofs','parent_report_overrides') AND c.relrowsecurity
) = 2 AS parent_rls_enabled \gset
\if :parent_rls_enabled
\else
DO $$ BEGIN RAISE EXCEPTION 'Expected parent table RLS; apply and verify migrations first'; END $$;
\endif

-- Explicit table-level permissions are sufficient: new tables have no
-- sequence-backed IDs; enums use existing schema/type usage privileges.
-- Subscription events are append-only. Private proof deletion belongs only
-- to the purge worker; app permission to delete other school data is untouched.
GRANT SELECT, UPDATE ON public.subscription_plan_configs TO :"app_role";
GRANT SELECT, INSERT, UPDATE ON public.school_subscriptions TO :"app_role";
GRANT SELECT, INSERT ON public.subscription_events TO :"app_role";
GRANT SELECT, INSERT, UPDATE ON public.subscription_reminders TO :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_email_actions TO :"app_role";
GRANT SELECT, INSERT, UPDATE ON public.parent_portal_config TO :"app_role";
GRANT SELECT, INSERT, UPDATE ON public.parent_payment_proofs TO :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON public.parent_report_overrides TO :"app_role";
GRANT SELECT, DELETE ON public.parent_payment_proofs, public.parent_report_overrides TO :"purge_role";

-- Deployment readiness checker needs only these three migration metadata columns.
GRANT SELECT (migration_name, finished_at, rolled_back_at)
ON public._prisma_migrations TO :"app_role";

-- Fail/rollback if old inherited grants defeat the new security boundaries.
SELECT NOT (
  has_table_privilege(:'app_role', 'public.schools', 'DELETE,TRUNCATE') OR
  has_table_privilege(:'app_role', 'public.subscription_plan_configs', 'INSERT,DELETE,TRUNCATE') OR
  has_table_privilege(:'app_role', 'public.school_subscriptions', 'DELETE,TRUNCATE') OR
  has_table_privilege(:'app_role', 'public.subscription_events', 'UPDATE,DELETE,TRUNCATE') OR
  has_table_privilege(:'app_role', 'public.subscription_reminders', 'DELETE,TRUNCATE') OR
  has_table_privilege(:'app_role', 'public.parent_portal_config', 'DELETE,TRUNCATE') OR
  has_table_privilege(:'app_role', 'public.parent_payment_proofs', 'DELETE,TRUNCATE') OR
  has_table_privilege(:'app_role', 'public.parent_report_overrides', 'TRUNCATE') OR
  has_table_privilege(:'purge_role', 'public.parent_payment_proofs', 'INSERT,UPDATE,TRUNCATE') OR
  has_table_privilege(:'purge_role', 'public.parent_report_overrides', 'INSERT,UPDATE,TRUNCATE') OR
  has_table_privilege(:'purge_role', 'public.subscription_plan_configs', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR
  has_table_privilege(:'purge_role', 'public.school_subscriptions', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR
  has_table_privilege(:'purge_role', 'public.subscription_events', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR
  has_table_privilege(:'purge_role', 'public.subscription_reminders', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR
  has_table_privilege(:'purge_role', 'public.staff_email_actions', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR
  has_table_privilege(:'purge_role', 'public.parent_portal_config', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
) AS grants_valid \gset
\if :grants_valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Unexpected inherited privileges; review role configuration before proceeding'; END $$;
\endif
COMMIT;
