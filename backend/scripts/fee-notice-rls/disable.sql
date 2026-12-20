-- Staging rollback. Keep restricted credentials and application scoping.
\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE public.fee_notice_revisions DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_notice_revisions NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fee_notices DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_notices NO FORCE ROW LEVEL SECURITY;
DROP POLICY fee_notice_revision_app ON public.fee_notice_revisions;
DROP POLICY fee_notice_revision_school_scope ON public.fee_notice_revisions;
DROP POLICY fee_notice_roles ON public.fee_notices;
DROP POLICY fee_notice_school_scope ON public.fee_notices;
COMMIT;
