-- Read-only verification of effective grants after migration and grants.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
WITH wanted(table_name, privileges) AS (VALUES
 ('subscription_plan_configs',ARRAY['SELECT','UPDATE']),
 ('school_subscriptions',ARRAY['SELECT','INSERT','UPDATE']),
 ('subscription_events',ARRAY['SELECT','INSERT']),
 ('subscription_reminders',ARRAY['SELECT','INSERT','UPDATE']),
 ('staff_email_actions',ARRAY['SELECT','INSERT','UPDATE','DELETE']),
 ('parent_portal_config',ARRAY['SELECT','INSERT','UPDATE']),
 ('parent_payment_proofs',ARRAY['SELECT','INSERT','UPDATE']),
 ('parent_report_overrides',ARRAY['SELECT','INSERT','UPDATE','DELETE']),
 ('student_credit_entries',ARRAY['SELECT','INSERT']),
 ('student_photo_cleanup',ARRAY['SELECT','INSERT','UPDATE','DELETE'])
)
SELECT NOT EXISTS (
 SELECT 1 FROM wanted CROSS JOIN LATERAL unnest(privileges) AS p(privilege)
 WHERE NOT has_table_privilege(:'app_role','public.'||table_name,privilege)
) AND has_table_privilege(:'purge_role','public.parent_payment_proofs','SELECT')
 AND has_table_privilege(:'purge_role','public.parent_payment_proofs','DELETE')
 AND has_table_privilege(:'purge_role','public.parent_report_overrides','SELECT')
 AND has_table_privilege(:'purge_role','public.parent_report_overrides','DELETE')
 AND NOT has_table_privilege(:'app_role','public.schools','DELETE,TRUNCATE')
 AND NOT has_table_privilege(:'app_role','public.subscription_events','UPDATE,DELETE,TRUNCATE')
 AND NOT has_table_privilege(:'app_role','public.parent_payment_proofs','DELETE,TRUNCATE')
 AND NOT has_table_privilege(:'purge_role','public.parent_payment_proofs','INSERT,UPDATE,TRUNCATE')
 AND NOT has_table_privilege(:'purge_role','public.subscription_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 AND NOT has_table_privilege(:'app_role','public.student_photo_cleanup','TRUNCATE')
 AND NOT has_table_privilege(:'purge_role','public.student_photo_cleanup','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 AND NOT has_table_privilege(:'app_role','public.student_credit_entries','UPDATE,DELETE,TRUNCATE')
 AND NOT has_table_privilege(:'purge_role','public.student_credit_entries','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 AND EXISTS (SELECT 1 FROM pg_class WHERE oid='public.student_credit_entries'::regclass AND relrowsecurity)
 AND (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('parent_payment_proofs','parent_report_overrides') AND relrowsecurity)=2
 AS valid \gset
\if :valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Release grants or parent RLS postcheck failed'; END $$;
\endif
SET LOCAL ROLE :"app_role";
SELECT count(migration_name),count(finished_at),count(rolled_back_at) FROM public._prisma_migrations;
SELECT count(*) = 3 AS config_ok FROM public.subscription_plan_configs \gset
\if :config_ok
\else
DO $$ BEGIN RAISE EXCEPTION 'Expected three configured plans'; END $$;
\endif
SELECT set_config('app.school_id','',true);
SELECT count(*)=0 AS proof_hidden FROM public.parent_payment_proofs \gset
\if :proof_hidden
\else
DO $$ BEGIN RAISE EXCEPTION 'Unscoped private evidence visible'; END $$;
\endif
SELECT count(*)=0 AS credit_hidden FROM public.student_credit_entries \gset
\if :credit_hidden
\else
DO $$ BEGIN RAISE EXCEPTION 'Unscoped student refund credit visible'; END $$;
\endif
RESET ROLE;
SET LOCAL ROLE :"purge_role";
SELECT count(*)=0 AS purge_hidden FROM public.parent_report_overrides \gset
\if :purge_hidden
\else
DO $$ BEGIN RAISE EXCEPTION 'Unscoped private overrides visible'; END $$;
\endif
ROLLBACK;
