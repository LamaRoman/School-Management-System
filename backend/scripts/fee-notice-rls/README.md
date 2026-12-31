# Fee notice row-level security pilot

The pilot covers `FeeNotice` and `FeeNoticeRevision`. Revisions inherit the school of their parent notice. Payments, students, and academic years still use the application's existing ownership checks.

## Prepare staging

1. Use a dedicated Railway staging database with synthetic or sanitized representative data. Keep the schema-owner connection for migrations. Create distinct app and purge login roles without ownership, superuser, role-creation, or RLS-bypass privileges. The app role needs the existing application's DML grants on its ordinary tables. The pilot script sets the grants for the protected tables and the purge worker, removes hard-delete access on `School` from the app role, and rejects inherited privileges that defeat those checks. Keep both runtime credentials separate from the migration credential.
2. Apply normal Prisma migrations using the owner. The repo's default Railway start command runs migrations using `DATABASE_URL`. For the staging service, run migrations separately with the owner and use `node dist/server.js` as the service start command. Set `DATABASE_URL` to the restricted app connection and `SCHOOL_PURGE_DATABASE_URL` to the restricted purge connection. Use a one-connection pool for the purge URL. Deploy the transaction-aware app and verify the fee endpoints and worker before activating RLS.
3. Capture a baseline with the staging pool size and representative data from several schools. Include section issuance, payment posting, and payment-history search. Record p95 response time, connection-pool wait, and timeouts. As a starting gate, require each p95 to stay within 15% of its baseline and allow zero new pool timeouts under the same workload. Record any different limits before the trial.

## Enable and verify

From `backend/`, with `STAGING_MIGRATION_DATABASE_URL` pointing at staging and the two roles already provisioned:

```bash
psql -X "$STAGING_MIGRATION_DATABASE_URL" \
  -v app_role=zentara_staging_app -v purge_role=zentara_staging_purge \
  -f scripts/fee-notice-rls/enable.sql
```

The script checks cross-school associations on existing notices and linked payments before activation. Investigate any mismatch before retrying. It enables and forces the policies in one transaction.

Run the backend suite on a **separate disposable test database** with the same policies and grants. The [CI job](../../../.github/workflows/pull-request-checks.yml) demonstrates provisioning. Set `NODE_ENV=test`, `TEST_FEE_NOTICE_RLS=1`, a test JWT secret, and URLs for the restricted app, restricted purge, and privileged test fixture clients. The fixture role needs to own test tables used for direct setup and be able to clear both protected tables while RLS is forced. Keep this role and its credentials confined to the disposable test environment. The suite deletes fixture data and should never target staging or production.

On staging, smoke-test notice issuance, revision and history, payment posting, fee-start correction, ledger and report search, and a scheduled purge with two synthetic schools. The worker discovers due schools, then sets the selected school's context in each purge transaction. Repeat the baseline workload with RLS enabled and check the recorded limits.

## Rehearse rollback

From the same isolated staging environment, use the schema owner to disable the two policies:

```bash
psql -X "$STAGING_MIGRATION_DATABASE_URL" -f scripts/fee-notice-rls/disable.sql
```

Keep the transaction-aware build, the existing app filters, and both restricted credentials. The rollback only removes RLS from the pilot tables. Rerun the existing app-level isolation and fee tests with `TEST_FEE_NOTICE_RLS` unset. Re-enable the policies using the same activation procedure after the rehearsal.

## Production migration automation (manual release gate)

No production database migration may run merely because someone pushes or merges main. The current release workflow is manual-only and must be dispatched from the explicitly reviewed current main commit, with the exact authorization phrase, backup checksum and independently verified runtime/purge identities. The GitHub environment must require an authorized reviewer and the production-specific project token must remain confined to it. Never put owner database credentials into GitHub or an API deployment.

**Do not push or merge main before the owner has approved the production release, and before every production hosting auto-deploy trigger (API, frontend, public websites) is independently verified and controlled.** A manual workflow does not disable hosting Git auto-deploys. A safer release is a reviewed release branch and explicitly controlled deployment, with temporary hosting deployment controls approved by the owner before merging the workflow to main. Main must not be advanced while the reviewed migration is running. Keep the previous compatible API and frontend serving until database checks pass.

The production API should run `node dist/server.js` and retain its separate restricted credentials. Its read-only pre-deploy gate should run `node scripts/verify-migrations.cjs --runtime-grants`, with a suitable timeout, and health check `/health`. Never invoke Prisma migrate on API startup. Railway announced Config as Code retirement on 1 January 2027 ([official documentation](https://docs.railway.com/config-as-code)); verify dashboard/Infrastructure as Code settings separately before authorizing release, even if legacy railway.json contains the safe fallback configuration.

The production workflow verifies exact scope, the reviewed SHA and a supplied backup checksum (operator must already have verified restore privately), resolves database references only inside a temporary private sandbox, checks actual owner/app/purge endpoint and role identity, runs the read-only role preflight, applies pending migrations as owner, applies explicit grants even on a retry, checks migrations, and verifies role permissions. No automatic API/frontend deployment is part of the workflow. Do not disable gates after failure; diagnose the exact mismatch. Rollback of code is separate from database restoration; an earlier compatible binary can serve additive schema changes only if verified. Restoring a pre-change backup can discard every legitimate write since that backup and requires explicit approval after pausing writes and confirming recovery impact.

### Restricted-role grants for the 29 December 2026 release

The new subscription, staff email-action, and parent-portal migrations intentionally do not hard-code environment-specific runtime roles. Existing least-privilege Railway users do not automatically receive access to the new tables. A schema-owner migration alone can succeed while the app fails to authenticate or operate. **Do not start the API until the post-migration grant script has succeeded.**

For each explicitly verified isolated target, first obtain a database backup, run and verify all Prisma migrations as schema owner, confirm the existing app and separate purge roles refer to that same database, then run the idempotent explicit grants:

```sh
psql -X "$VERIFIED_OWNER_DATABASE_URL" \
  -v expected_db="$VERIFIED_DATABASE_NAME" \
  -v app_role="$VERIFIED_RUNTIME_ROLE" \
  -v purge_role="$VERIFIED_PURGE_ROLE" \
  -f scripts/fee-notice-rls/grant-release-20261229.sql
```

The script does not create users, change passwords, grant superuser/BYPASSRLS, disable RLS, or grant broad default schema permissions. It adds only the operations used by the runtime, keeping subscription events append-only and parent payment proof deletion restricted to the scoped purge worker. It also grants the readiness check's three migration metadata columns. A failed guard rolls back the script; diagnose inherited role privileges rather than weakening policy. New tables do not use sequence-backed IDs. For the separate test/production environment use its verified role configuration, never copy Staging credentials or target automatically. For production, running and validating this step requires explicit release authorization; no production connection was used to develop or test this script.

The original fee-notice RLS pilot does not need to be re-enabled to apply these additive privileges; its policy-creating script is not an idempotent substitute. After applying the grants, verify actual restricted-role auth, subscription reads/updates and parent-portal writes, denied app proof deletion and audit-event update, and scoped purge behavior. Keep backups of the target and record checks before any subsequent deployment.

For the later parent fee notice delivery migration, run the new guarded role-grant script after the migration and before verifying runtime grants or deploying the API:
```sh
psql -X "$MIGRATION_DATABASE_URL" -v expected_db="$EXPECTED_DB" -v app_role="$APP_ROLE" -v purge_role="$PURGE_ROLE" -f scripts/fee-notice-rls/grant-release-20261230.sql
```
The delivery table is separate from charge, receipt and original fee-notice tables. No existing row is changed.

### Student stock refund-credit subledger (after student stock and refund migrations)

After deploying the additive student-stock, refund-credit and refund-reversal migrations to an authorized database, the schema owner must apply `grant-student-refund-credit.sql` with the same verified distinct restricted runtime application and purge roles used above. The application role receives SELECT and INSERT only; no UPDATE, DELETE or TRUNCATE. The migration enables tenant RLS on the credit entries, and student credit operations must use the school transaction context. The purge role does not receive direct access: the existing tenant purge removes credit entries via their journal cascade. The runtime pre-deploy check verifies the grants and RLS and fails closed. Apply to separate staging first and run the stock/credit integration, restricted-role and school-purge regression before a production migration. Never use an owner connection for the API.
