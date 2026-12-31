-- Staging opt-in. Run with psql as the schema owner after deploying the
-- transaction wiring. app_role and purge_role are pre-created login roles.
\set ON_ERROR_STOP on
BEGIN;

SELECT EXISTS (
  SELECT 1
  FROM pg_roles AS app, pg_roles AS worker
  WHERE app.rolname = :'app_role' AND worker.rolname = :'purge_role'
    AND app.oid <> worker.oid
    AND app.rolcanlogin AND worker.rolcanlogin
    AND NOT (app.rolsuper OR app.rolbypassrls OR app.rolcreaterole)
    AND NOT (worker.rolsuper OR worker.rolbypassrls OR worker.rolcreaterole)
    AND NOT pg_has_role(app.oid, worker.oid, 'MEMBER')
    AND NOT pg_has_role(worker.oid, app.oid, 'MEMBER')
    AND NOT EXISTS (
      SELECT 1 FROM pg_roles AS elevated
      WHERE (elevated.rolsuper OR elevated.rolbypassrls OR elevated.rolcreaterole)
        AND (pg_has_role(app.oid, elevated.oid, 'MEMBER') OR pg_has_role(worker.oid, elevated.oid, 'MEMBER'))
    )
    AND NOT EXISTS (
      SELECT 1 FROM pg_class
      WHERE oid IN ('public.schools'::regclass, 'public.fee_notices'::regclass,
                    'public.fee_notice_revisions'::regclass)
        AND (pg_has_role(app.oid, relowner, 'MEMBER') OR pg_has_role(worker.oid, relowner, 'MEMBER'))
    )
) AS roles_valid \gset
\if :roles_valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Expected distinct restricted app and purge login roles'; END $$;
\endif

-- Investigate historical ownership mismatches before applying tenant policies.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.fee_notices AS notice
    JOIN public.academic_years AS notice_year ON notice_year.id = notice.academic_year_id
    JOIN public.students AS student ON student.id = notice.student_id
    JOIN public.sections AS section ON section.id = student.section_id
    JOIN public.grades AS grade ON grade.id = section.grade_id
    JOIN public.academic_years AS student_year ON student_year.id = grade.academic_year_id
    WHERE notice.school_id <> notice_year.school_id OR notice.school_id <> student_year.school_id
  ) OR EXISTS (
    SELECT 1 FROM public.fee_payments AS payment
    JOIN public.fee_notices AS notice ON notice.id = payment.notice_id
    JOIN public.academic_years AS payment_year ON payment_year.id = payment.academic_year_id
    WHERE notice.school_id <> payment_year.school_id OR notice.student_id <> payment.student_id
  ) THEN
    RAISE EXCEPTION 'Fee notice, roster, or payment ownership mismatch';
  END IF;
END $$;

REVOKE ALL ON public.fee_notices, public.fee_notice_revisions FROM PUBLIC, :"app_role", :"purge_role";
REVOKE DELETE, TRUNCATE ON public.schools FROM PUBLIC, :"app_role";
GRANT USAGE ON SCHEMA public TO :"app_role", :"purge_role";
GRANT SELECT, INSERT, UPDATE ON public.fee_notices TO :"app_role";
GRANT SELECT, INSERT ON public.fee_notice_revisions TO :"app_role";
REVOKE DELETE, TRUNCATE ON public.parent_payment_proofs FROM PUBLIC, :"app_role";
GRANT SELECT, INSERT, UPDATE ON public.parent_payment_proofs TO :"app_role";
REVOKE ALL ON public.parent_fee_notice_deliveries FROM PUBLIC, :"app_role", :"purge_role";
GRANT SELECT, INSERT ON public.parent_fee_notice_deliveries TO :"app_role";
GRANT SELECT, DELETE ON public.parent_fee_notice_deliveries TO :"purge_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON public.parent_report_overrides TO :"app_role";
GRANT SELECT, UPDATE, INSERT ON public.parent_portal_config TO :"app_role";
GRANT SELECT, DELETE ON public.fee_notices TO :"purge_role";

-- Discovery and upload checks, followed by one school's purge.
GRANT SELECT, DELETE ON public.schools TO :"purge_role";
GRANT UPDATE (id) ON public.schools TO :"purge_role";
GRANT SELECT ON public.gallery_photos, public.announcements, public.students,
  public.sections, public.grades, public.academic_years, public.users TO :"purge_role";
GRANT SELECT, DELETE ON public.token_blocklist, public.login_attempts,
  public.fee_payments, public.bank_reconciliation_matches, public.stock_documents,
  public.accounting_journals, public.parent_payment_proofs, public.parent_report_overrides TO :"purge_role";

SELECT NOT (
  has_table_privilege(:'app_role', 'public.schools', 'DELETE,TRUNCATE') OR
  has_table_privilege(:'app_role', 'public.fee_notices', 'DELETE,TRUNCATE') OR
  has_table_privilege(:'app_role', 'public.fee_notice_revisions', 'UPDATE,DELETE,TRUNCATE') OR
  has_table_privilege(:'purge_role', 'public.fee_notices', 'INSERT,UPDATE,TRUNCATE') OR
  has_table_privilege(:'purge_role', 'public.fee_notice_revisions', 'INSERT,UPDATE,DELETE,TRUNCATE')
) AS grants_valid \gset
\if :grants_valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Pilot roles inherit unexpected table privileges'; END $$;
\endif

-- Make tenant checks restrictive so that any future permissive policy must
-- still satisfy them. The role policies and table grants allow operations.
CREATE POLICY fee_notice_school_scope ON public.fee_notices AS RESTRICTIVE
  USING (school_id = NULLIF(current_setting('app.school_id', true), ''))
  WITH CHECK (school_id = NULLIF(current_setting('app.school_id', true), ''));
CREATE POLICY fee_notice_roles ON public.fee_notices TO :"app_role", :"purge_role"
  USING (true) WITH CHECK (true);

CREATE POLICY fee_notice_revision_school_scope ON public.fee_notice_revisions AS RESTRICTIVE
  USING (EXISTS (
    SELECT 1 FROM public.fee_notices AS notice
    WHERE notice.id = fee_notice_revisions.notice_id AND notice.school_id = NULLIF(current_setting('app.school_id', true), '')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.fee_notices AS notice
    WHERE notice.id = fee_notice_revisions.notice_id AND notice.school_id = NULLIF(current_setting('app.school_id', true), '')
  ));
CREATE POLICY fee_notice_revision_app ON public.fee_notice_revisions TO :"app_role"
  USING (true) WITH CHECK (true);

ALTER TABLE public.fee_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_notices FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fee_notice_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_notice_revisions FORCE ROW LEVEL SECURITY;
COMMIT;

-- Student credit is immutable and scoped by its own migration RLS policies.
\i scripts/fee-notice-rls/grant-student-refund-credit.sql
