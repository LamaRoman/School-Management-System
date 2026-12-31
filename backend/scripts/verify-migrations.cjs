const { readdirSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { PrismaClient } = require('@prisma/client');

const migrationRoot = join(__dirname, '..', 'prisma', 'migrations');

async function verifyMigrations(prisma) {
  const expected = readdirSync(migrationRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name);
  if (!expected.length || expected.some(name => !existsSync(join(migrationRoot, name, 'migration.sql')))) {
    throw new Error('The release is missing its SQL migration files.');
  }

  const records = await prisma.$queryRaw`
    SELECT migration_name, finished_at, rolled_back_at
    FROM public._prisma_migrations
  `;
  const failed = records.filter(row => !row.finished_at && !row.rolled_back_at);
  if (failed.length) {
    throw new Error('An unfinished migration needs attention before deployment.');
  }

  const applied = new Set(records
    .filter(row => row.finished_at && !row.rolled_back_at)
    .map(row => row.migration_name));
  const pending = expected.filter(name => !applied.has(name));
  if (pending.length) {
    throw new Error(`Deployment blocked by unapplied migrations: ${pending.sort().join(', ')}`);
  }
  console.log(`Verified ${expected.length} applied migrations. The release can start.`);
}

async function verifyTarget(prisma) {
  const url = new URL(process.env.DATABASE_URL);
  if (!url.hostname.endsWith('.railway.internal') || url.username === 'zentara_production_app') {
    throw new Error('Expected the production private migration connection.');
  }
  const [role] = await prisma.$queryRaw`
    SELECT pg_has_role(current_user, relowner, 'USAGE') AS owns_migration_table
    FROM pg_class
    WHERE oid = 'public._prisma_migrations'::regclass
  `;
  if (!role?.owns_migration_table) {
    throw new Error('The migration connection does not own the migration table.');
  }
}

// Run in the new API pre-deploy container using restricted runtime credentials.
// Applied migration files alone are not proof that newly-added tables are usable.
async function verifyRuntimeGrants(prisma) {
  const app = new URL(process.env.DATABASE_URL);
  const purge = new URL(process.env.SCHOOL_PURGE_DATABASE_URL);
  const target = url => [url.searchParams.get("host") || url.hostname,
    url.port || "5432", url.pathname, url.searchParams.get("schema") || "public"].join("|");
  const appRole = decodeURIComponent(app.username);
  const purgeRole = decodeURIComponent(purge.username);
  if (!appRole || !purgeRole || appRole === purgeRole || target(app) !== target(purge)) {
    throw new Error("Expected separate restricted application and purge roles on the same database.");
  }
  const [result] = await prisma.$queryRaw`
    WITH wanted(table_name, privileges) AS (VALUES
      ('subscription_plan_configs', ARRAY['SELECT','UPDATE']),
      ('school_subscriptions', ARRAY['SELECT','INSERT','UPDATE']),
      ('subscription_events', ARRAY['SELECT','INSERT']),
      ('subscription_reminders', ARRAY['SELECT','INSERT','UPDATE']),
      ('staff_email_actions', ARRAY['SELECT','INSERT','UPDATE','DELETE']),
      ('parent_portal_config', ARRAY['SELECT','INSERT','UPDATE']),
      ('parent_payment_proofs', ARRAY['SELECT','INSERT','UPDATE']),
      ('parent_fee_notice_deliveries', ARRAY['SELECT','INSERT']),
      ('parent_report_overrides', ARRAY['SELECT','INSERT','UPDATE','DELETE']),
      ('student_credit_entries', ARRAY['SELECT','INSERT']),
      ('student_photo_cleanup', ARRAY['SELECT','INSERT','UPDATE','DELETE'])
    )
    SELECT current_user::text = ${appRole} AND EXISTS (
      SELECT 1 FROM pg_roles a, pg_roles b
      WHERE a.rolname = ${appRole} AND b.rolname = ${purgeRole}
      AND a.oid <> b.oid AND a.rolcanlogin AND b.rolcanlogin
      AND NOT (a.rolsuper OR a.rolbypassrls OR a.rolcreaterole OR a.rolcreatedb)
      AND NOT (b.rolsuper OR b.rolbypassrls OR b.rolcreaterole OR b.rolcreatedb)
      AND NOT pg_has_role(a.oid,b.oid,'MEMBER') AND NOT pg_has_role(b.oid,a.oid,'MEMBER')
      AND NOT EXISTS (
        SELECT 1 FROM pg_roles elevated
        WHERE (elevated.rolsuper OR elevated.rolbypassrls OR elevated.rolcreaterole OR elevated.rolcreatedb)
        AND (pg_has_role(a.oid,elevated.oid,'MEMBER') OR pg_has_role(b.oid,elevated.oid,'MEMBER'))
      )
    ) AND NOT EXISTS (
      SELECT 1 FROM wanted CROSS JOIN LATERAL unnest(privileges) p(privilege)
      WHERE NOT has_table_privilege(current_user,'public.'||table_name,privilege)
    )
    AND has_table_privilege(${purgeRole},'public.parent_fee_notice_deliveries','SELECT')
    AND has_table_privilege(${purgeRole},'public.parent_fee_notice_deliveries','DELETE')
    AND NOT has_table_privilege(current_user,'public.parent_fee_notice_deliveries','UPDATE,DELETE,TRUNCATE')
    AND NOT has_table_privilege(${purgeRole},'public.parent_fee_notice_deliveries','INSERT,UPDATE,TRUNCATE')
    AND has_table_privilege(${purgeRole},'public.parent_payment_proofs','SELECT')
    AND has_table_privilege(${purgeRole},'public.parent_payment_proofs','DELETE')
    AND has_table_privilege(${purgeRole},'public.parent_report_overrides','SELECT')
    AND has_table_privilege(${purgeRole},'public.parent_report_overrides','DELETE')
    AND NOT has_table_privilege(current_user,'public.student_photo_cleanup','TRUNCATE')
    AND NOT has_table_privilege(${purgeRole},'public.student_photo_cleanup','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    AND NOT has_table_privilege(current_user,'public.student_credit_entries','UPDATE,DELETE,TRUNCATE')
    AND NOT has_table_privilege(${purgeRole},'public.student_credit_entries','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    AND EXISTS (SELECT 1 FROM pg_class WHERE oid='public.student_credit_entries'::regclass AND relrowsecurity)
    AND NOT has_table_privilege(current_user,'public.schools','DELETE,TRUNCATE')
    AND NOT has_table_privilege(current_user,'public.subscription_events','UPDATE,DELETE,TRUNCATE')
    AND NOT has_table_privilege(current_user,'public.parent_payment_proofs','DELETE,TRUNCATE')
    AND NOT has_table_privilege(${purgeRole},'public.parent_payment_proofs','INSERT,UPDATE,TRUNCATE')
    AND NOT has_table_privilege(${purgeRole},'public.subscription_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    AND (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname IN ('parent_payment_proofs','parent_report_overrides','parent_fee_notice_deliveries') AND relrowsecurity)=3
    AS valid
  `;
  if (!result?.valid) {
    throw new Error("Deployment blocked by missing or excessive runtime grants or missing parent row-level security.");
  }
  console.log("Verified restricted application and purge role privileges.");
}

async function main() {
  const prisma = new PrismaClient();
  try {
    if (process.argv[2] === '--prepare') {
      await verifyTarget(prisma);
    } else {
      await verifyMigrations(prisma);
      if (process.argv[2] === "--runtime-grants") await verifyRuntimeGrants(prisma);
    }
  } catch (error) {
    if (error.constructor === Error) {
      console.error(error.message);
    } else {
      console.error('Could not check the migration history. Verify database access and migration-table grants.');
    }
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error('Could not open or close the migration database connection.');
  process.exitCode = 1;
});
