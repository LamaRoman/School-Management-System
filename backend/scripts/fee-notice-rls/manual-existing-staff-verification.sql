-- Owner-authorized one-time release operation. No permanent verification bypass.
-- Input IDs come solely from the verified private pre-cutover backup manifest,
-- not from a live broad UPDATE. Do not commit or print the private manifest.
\set ON_ERROR_STOP on
\set QUIET on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '20s';

SELECT current_database() = :'expected_db'
  AND current_user = :'expected_owner'
  AND current_database() IN ('railway', 'school_manual_staff_qa_20261230')
  AND :'verified_backup_sha256' ~ '^[0-9a-f]{64}$'
  AND :'verified_backup_sha256' !~ '^0+$'
  AND (SELECT count(*) FROM public._prisma_migrations
       WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)=84
  AND NOT EXISTS (SELECT 1 FROM public._prisma_migrations
       WHERE finished_at IS NULL AND rolled_back_at IS NULL)
  AND EXISTS (SELECT 1 FROM public._prisma_migrations
       WHERE migration_name='20261229080000_parent_portal'
       AND finished_at IS NOT NULL AND rolled_back_at IS NULL)
  AS target_valid \gset
\if :target_valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Manual staff verification target/migration/backup preflight failed'; END $$;
\endif

-- Prevent an account creation, role change or deactivation racing the exact-set
-- check. Execute only during the agreed maintenance/write-quiescence window.
LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE approved_existing_staff_ids (id text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO approved_existing_staff_ids(id)
SELECT value FROM jsonb_array_elements_text(:'approved_staff_ids_json'::jsonb) AS t(value);
SELECT
  (SELECT count(*) FROM approved_existing_staff_ids)=7
  AND NOT EXISTS (SELECT 1 FROM approved_existing_staff_ids WHERE id !~ '^[A-Za-z0-9_-]{1,100}$')
  AND EXISTS (SELECT 1 FROM public.users WHERE id=:'audit_actor_id' AND role='SUPER_ADMIN' AND is_active)
  AND (SELECT count(*) FROM public.users WHERE role IN ('TEACHER','ACCOUNTANT') AND is_active)=7
  AND NOT EXISTS (
    (SELECT id FROM public.users WHERE role IN ('TEACHER','ACCOUNTANT') AND is_active
     EXCEPT SELECT id FROM approved_existing_staff_ids)
    UNION ALL
    (SELECT id FROM approved_existing_staff_ids EXCEPT
     SELECT id FROM public.users WHERE role IN ('TEACHER','ACCOUNTANT') AND is_active)
  )
  AND NOT EXISTS (SELECT 1 FROM public.users u JOIN approved_existing_staff_ids a USING(id)
      WHERE staff_password_setup_pending OR needs_manual_password_setup)
  AS approved_set_valid \gset
\if :approved_set_valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Active staff identity set or eligibility changed; stop and obtain fresh owner authorization'; END $$;
\endif

-- Either all seven still need verification, or an already-completed exact
-- prior transaction (after uncertain acknowledgement) can be verified without
-- changing timestamps or duplicating audit history. Mixed state is a blocker.
SELECT count(*)=7 AS all_unverified
FROM public.users u JOIN approved_existing_staff_ids a USING(id)
WHERE u.email_verified_at IS NULL \gset
\if :all_unverified
WITH verified AS (
  UPDATE public.users u
  SET email_verified_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
  FROM approved_existing_staff_ids a
  WHERE u.id=a.id AND u.is_active AND u.role IN ('TEACHER','ACCOUNTANT')
    AND u.email_verified_at IS NULL
  RETURNING u.id
), audited AS (
  INSERT INTO public.audit_logs(id,user_id,action,entity,entity_id,detail,created_at)
  SELECT gen_random_uuid()::text, :'audit_actor_id',
    'STAFF_EMAIL_VERIFIED_MANUAL_OWNER_APPROVAL', 'User', id,
    jsonb_build_object(
      'method','OWNER_MANUAL_APPROVAL',
      'reason','One-time owner-approved verification of existing active staff at release cutover; not email-link verification.',
      'preCutoverBackupSHA256',:'verified_backup_sha256'),
    CURRENT_TIMESTAMP
  FROM verified RETURNING 1
)
SELECT (SELECT count(*) FROM verified)=7 AND (SELECT count(*) FROM audited)=7 AS write_valid \gset
\if :write_valid
\else
DO $$ BEGIN RAISE EXCEPTION 'Manual verification/audit row count differs; transaction rolled back'; END $$;
\endif
\else
SELECT count(*)=7 AS already_applied
FROM public.users u JOIN approved_existing_staff_ids a USING(id)
WHERE u.email_verified_at IS NOT NULL AND
  (SELECT count(*) FROM public.audit_logs l
   WHERE l.user_id=:'audit_actor_id' AND l.entity='User' AND l.entity_id=u.id
     AND l.action='STAFF_EMAIL_VERIFIED_MANUAL_OWNER_APPROVAL'
     AND l.detail->>'method'='OWNER_MANUAL_APPROVAL'
     AND l.detail->>'preCutoverBackupSHA256'=:'verified_backup_sha256')=1 \gset
\if :already_applied
\else
DO $$ BEGIN RAISE EXCEPTION 'Unexpected pre-existing verification state; no values changed'; END $$;
\endif
\endif
COMMIT;
\set QUIET off
\echo Seven exact owner-approved staff verification records and audit evidence validated.
