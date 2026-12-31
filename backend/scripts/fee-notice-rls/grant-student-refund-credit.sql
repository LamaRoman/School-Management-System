\set ON_ERROR_STOP on
BEGIN;
REVOKE ALL ON public.student_credit_entries FROM PUBLIC, :"app_role", :"purge_role";
GRANT SELECT, INSERT ON public.student_credit_entries TO :"app_role";
-- Purge removes entries via the existing journal cascade: no direct grant.
REVOKE ALL ON public.student_photo_cleanup FROM PUBLIC, :"app_role", :"purge_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_photo_cleanup TO :"app_role";
COMMIT;
