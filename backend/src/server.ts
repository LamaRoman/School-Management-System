import { env, hasWeakDevelopmentJwtSecret } from "./config/env";
import app from "./app";
import { closeBrowser } from "./modules/pdf/pdf.service";
import { purgeDueSchools } from "./modules/schools/schoolDeletion.service";
import { cleanupExpiredAuthRecords } from "./modules/auth/auth";
import logger from "./utils/logger";

if (hasWeakDevelopmentJwtSecret) {
  logger.warn("JWT_SECRET is a known placeholder or shorter than 32 characters. Set a strong secret before deploying.");
}

// ─── Periodic cleanup ─────────────────────────────────────
// Purge expired token-blocklist entries (JWT already expired, revocation record
// is useless), stale login-attempt records (no activity for 1 hour), and
// expired refresh tokens.
// Runs every hour. Errors are logged but never crash the server.
setInterval(() => {
  cleanupExpiredAuthRecords().catch((err) =>
    logger.error({ err }, "Auth cleanup failed")
  );
}, 60 * 60 * 1000);

// Run on startup to catch missed deadlines after downtime. Schedule the next
// pass after this one finishes so a slow purge cannot overlap within a process.
async function runSchoolDeletion(): Promise<void> {
  try {
    await purgeDueSchools();
  } catch (err) {
    logger.error({ err }, "Scheduled school deletion failed");
  } finally {
    if (!shuttingDown) setTimeout(() => void runSchoolDeletion(), 15 * 60 * 1000).unref();
  }
}

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, "API server running");
  void runSchoolDeletion();
});

// ─── Graceful shutdown ────────────────────────────────────
// Runs on Ctrl+C, on Railway's deploy signal, and on each `node --watch`
// restart. Close the browser and HTTP server, then exit — otherwise the
// listener and hourly interval keep the process alive and the runtime has
// to force-kill it (slow dev restarts, ungraceful prod shutdowns).
let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await closeBrowser().catch(() => {});
  server.close(() => process.exit(0));
  // Safety net: exit even if lingering keep-alive connections stall close().
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
