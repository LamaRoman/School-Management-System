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

async function main() {
  const prisma = new PrismaClient();
  try {
    if (process.argv[2] === '--prepare') {
      await verifyTarget(prisma);
    } else {
      await verifyMigrations(prisma);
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
