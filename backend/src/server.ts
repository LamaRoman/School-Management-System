import { env, hasWeakDevelopmentJwtSecret } from "./config/env";
import app from "./app";
import { purgeDueSchools } from "./modules/schools/schoolDeletion.service";
import { cleanupExpiredAuthRecords } from "./modules/auth/auth";
import logger from "./utils/logger";
import { autoRecognitionConfig,msUntilNextRecognitionSweep } from "./modules/fees/accounting/autoFeeRecognition.config";
import { runAutomaticFeeRecognition } from "./modules/fees/accounting/autoFeeRecognition.service";
import { runSubscriptionReminders, subscriptionRemindersEnabled } from "./modules/subscriptions/subscriptionReminders.service";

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

// Explicit opt-in only. Sweep at startup to catch downtime, then hourly.
// A durable database claim also prevents overlapping worker processes sending the same reminder.
async function runSubscriptionReminderSchedule(): Promise<void> {
  try {
    await runSubscriptionReminders();
  } catch {
    logger.error("Scheduled subscription reminder sweep failed");
  } finally {
    if (!shuttingDown && subscriptionRemindersEnabled()) {
      setTimeout(() => void runSubscriptionReminderSchedule(), 60 * 60 * 1000).unref();
    }
  }
}

// One daily Nepal-time sweep and a startup catch-up. No extra scheduler service.
async function runFeeRecognitionSchedule():Promise<void> {
  try {
    const result=await runAutomaticFeeRecognition();
    if(result.posted||result.blocked)logger.info({posted:result.posted,blocked:result.blocked},"Automatic monthly fee recognition sweep");
  }catch{logger.error("Automatic monthly fee recognition sweep failed");}
  finally {
    if(!shuttingDown&&autoRecognitionConfig().enabled)setTimeout(()=>void runFeeRecognitionSchedule(),msUntilNextRecognitionSweep()).unref();
  }
}
const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, "API server running");
  void runSchoolDeletion();
  if (subscriptionRemindersEnabled()) void runSubscriptionReminderSchedule();
  if(autoRecognitionConfig().enabled)void runFeeRecognitionSchedule();
  else if(process.env.AUTO_FEE_RECOGNITION_ENABLED==="true")logger.warn("Automatic fee recognition requires a valid AUTO_FEE_RECOGNITION_START_BS cutoff; disabled.");
});

// ─── Graceful shutdown ────────────────────────────────────
// Runs on Ctrl+C, on Railway's deploy signal, and on each `node --watch`
// restart. Close the HTTP server, then exit — otherwise the
// listener and hourly interval keep the process alive and the runtime has
// to force-kill it (slow dev restarts, ungraceful prod shutdowns).
let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close(() => process.exit(0));
  // Safety net: exit even if lingering keep-alive connections stall close().
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
