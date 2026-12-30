-- Run as verified schema owner after applying parent delivery migration.
\set ON_ERROR_STOP on
BEGIN;
SELECT current_database()=:'expected_db' AND EXISTS (
  SELECT 1 FROM pg_roles a, pg_roles p, pg_class c
  WHERE a.rolname=:'app_role' AND p.rolname=:'purge_role' AND a.oid<>p.oid
  AND a.rolcanlogin AND p.rolcanlogin AND NOT (a.rolsuper OR a.rolbypassrls OR a.rolcreaterole)
  AND NOT (p.rolsuper OR p.rolbypassrls OR p.rolcreaterole)
  AND NOT pg_has_role(a.oid,p.oid,'MEMBER') AND NOT pg_has_role(p.oid,a.oid,'MEMBER')
  AND c.oid='public.parent_fee_notice_deliveries'::regclass AND c.relrowsecurity
  AND NOT pg_has_role(a.oid,c.relowner,'MEMBER') AND NOT pg_has_role(p.oid,c.relowner,'MEMBER')
  AND pg_has_role(current_user,c.relowner,'USAGE')
) AS valid \gset
\if :valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Unexpected database or roles'; END $$;
\endif
REVOKE ALL ON public.parent_fee_notice_deliveries FROM PUBLIC, :"app_role", :"purge_role";
GRANT SELECT, INSERT ON public.parent_fee_notice_deliveries TO :"app_role";
GRANT SELECT, DELETE ON public.parent_fee_notice_deliveries TO :"purge_role";
SELECT NOT has_table_privilege(:'app_role','public.parent_fee_notice_deliveries','UPDATE,DELETE,TRUNCATE')
 AND NOT has_table_privilege(:'purge_role','public.parent_fee_notice_deliveries','INSERT,UPDATE,TRUNCATE') AS valid \gset
\if :valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Unexpected inherited privileges'; END $$;
\endif
COMMIT;
