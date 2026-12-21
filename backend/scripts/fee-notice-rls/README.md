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

Run the Chrome-backed backend suite on a **separate disposable test database** with the same policies and grants. The [CI job](../../../.github/workflows/pull-request-checks.yml) demonstrates provisioning. Set `NODE_ENV=test`, `TEST_FEE_NOTICE_RLS=1`, a test JWT secret, and URLs for the restricted app, restricted purge, and privileged test fixture clients. The fixture role needs to own test tables used for direct setup and be able to clear both protected tables while RLS is forced. Keep this role and its credentials confined to the disposable test environment. The suite deletes fixture data and should never target staging or production.

On staging, smoke-test notice issuance, revision and history, payment posting, fee-start correction, ledger and report search, and a scheduled purge with two synthetic schools. The worker discovers due schools, then sets the selected school's context in each purge transaction. Repeat the baseline workload with RLS enabled and check the recorded limits.

## Rehearse rollback

From the same isolated staging environment, use the schema owner to disable the two policies:

```bash
psql -X "$STAGING_MIGRATION_DATABASE_URL" -f scripts/fee-notice-rls/disable.sql
```

Keep the transaction-aware build, the existing app filters, and both restricted credentials. The rollback only removes RLS from the pilot tables. Rerun the existing app-level isolation and fee tests with `TEST_FEE_NOTICE_RLS` unset. Re-enable the policies using the same activation procedure after the rehearsal.

## Production migration automation

The production API starts with `node dist/server.js` and keeps its restricted database credentials. The Production migrations workflow compares the candidate commit with the serving Railway deployment. Releases with the same migration history skip the sandbox. Releases with changes run `npm run migrate:prod` in a temporary private Railway sandbox and remove it after the run. If deployment metadata is unavailable, the workflow checks the database directly. The owner URL resolves from the Postgres service inside the sandbox.

Configure this once for production:

1. Create the GitHub environment `railway-production-migrations` and restrict deployments to the `main` branch. Save an environment-scoped Railway **project token** for production as the environment secret `RAILWAY_PRODUCTION_MIGRATION_TOKEN`. This token can operate on the production environment. Keep it confined to this workflow.
2. Enable **Wait for CI** on the production API's GitHub deployment trigger. A failed migration workflow blocks that release.
3. Using the database owner, allow the API role to read the three migration status columns. The release check needs no migration write access.

   ```sql
   GRANT SELECT (migration_name, finished_at, rolled_back_at)
   ON public._prisma_migrations TO zentara_production_app;
   ```

4. After this workflow and checker are on `main`, set the production API's **Pre-deploy Command** to `node scripts/verify-migrations.cjs` with a 30-second timeout. This independently blocks a deploy when any bundled migration is missing or a migration has failed. It also covers a manual redeploy or a CI run that did not complete.

Use additive migrations when the previous API needs to stay compatible during rollout. If a migration fails, check the failed migration and then rerun the workflow from `main`. After a successful retry, redeploy the intended commit if Railway already skipped it. A failed check leaves the prior API version serving. Schema changes applied by an earlier successful migration are still present.
