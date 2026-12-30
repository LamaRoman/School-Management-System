-- Package management is additive; existing schools deliberately remain without a subscription record (LEGACY).
CREATE TYPE "SubscriptionPlan" AS ENUM ('BASIC','STANDARD','PRO');
CREATE TABLE "subscription_plan_configs" (
 "plan" "SubscriptionPlan" NOT NULL, "monthly_price" INTEGER NOT NULL, "annual_price" INTEGER NOT NULL, "mid_monthly_price" INTEGER NOT NULL, "mid_annual_price" INTEGER NOT NULL, "large_monthly_price" INTEGER NOT NULL, "large_annual_price" INTEGER NOT NULL,
 "trial_days" INTEGER NOT NULL DEFAULT 0, "gallery_quota_mb" INTEGER NOT NULL DEFAULT 0, "gallery_image_max_mb" INTEGER NOT NULL DEFAULT 2,
 "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "subscription_plan_configs_pkey" PRIMARY KEY ("plan"),
 CONSTRAINT "subscription_config_nonnegative" CHECK ("monthly_price" >= 0 AND "annual_price" >= 0 AND "mid_monthly_price" >= 0 AND "mid_annual_price" >= 0 AND "large_monthly_price" >= 0 AND "large_annual_price" >= 0 AND "gallery_image_max_mb" BETWEEN 1 AND 15 AND "trial_days" BETWEEN 0 AND 365 AND "gallery_quota_mb" BETWEEN 0 AND 10240)
);
INSERT INTO "subscription_plan_configs" ("plan","monthly_price","annual_price","mid_monthly_price","mid_annual_price","large_monthly_price","large_annual_price","trial_days","gallery_quota_mb","updated_at") VALUES
 ('BASIC',1500,15000,2500,25000,3500,35000,0,0,CURRENT_TIMESTAMP),('STANDARD',2500,25000,3500,35000,4500,45000,14,0,CURRENT_TIMESTAMP),('PRO',4000,40000,5000,50000,6000,60000,30,500,CURRENT_TIMESTAMP);
CREATE TABLE "school_subscriptions" (
 "school_id" TEXT NOT NULL, "paid_plan" "SubscriptionPlan", "period_start" TIMESTAMP(3), "period_end" TIMESTAMP(3), "grace_days" INTEGER NOT NULL DEFAULT 7,
 "trial_plan" "SubscriptionPlan", "trial_start" TIMESTAMP(3), "trial_end" TIMESTAMP(3),
 "next_plan" "SubscriptionPlan", "next_period_start" TIMESTAMP(3), "next_period_end" TIMESTAMP(3),
 "gallery_quota_mb" INTEGER, "gallery_image_max_mb" INTEGER, "staff_attendance_addon" BOOLEAN NOT NULL DEFAULT false, "staff_attendance_seats" INTEGER NOT NULL DEFAULT 0, "max_plan_ever" "SubscriptionPlan" NOT NULL DEFAULT 'BASIC', "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "school_subscriptions_pkey" PRIMARY KEY ("school_id"), CONSTRAINT "school_subscriptions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "subscription_paid_bounds" CHECK ((paid_plan IS NULL AND period_start IS NULL AND period_end IS NULL) OR (paid_plan IS NOT NULL AND period_start IS NOT NULL AND period_end IS NOT NULL AND period_end > period_start)),
 CONSTRAINT "subscription_trial_bounds" CHECK ((trial_plan IS NULL AND trial_start IS NULL AND trial_end IS NULL) OR (trial_plan IN ('STANDARD','PRO') AND trial_start IS NOT NULL AND trial_end IS NOT NULL AND trial_end > trial_start)),
 CONSTRAINT "subscription_next_bounds" CHECK ((next_plan IS NULL AND next_period_start IS NULL AND next_period_end IS NULL) OR (next_plan IS NOT NULL AND next_period_start IS NOT NULL AND next_period_end IS NOT NULL AND next_period_end > next_period_start)),
 CONSTRAINT "subscription_limits" CHECK (grace_days BETWEEN 0 AND 30 AND (gallery_quota_mb IS NULL OR gallery_quota_mb BETWEEN 0 AND 10240) AND (gallery_image_max_mb IS NULL OR gallery_image_max_mb BETWEEN 1 AND 15) AND staff_attendance_seats >= 0)
);
CREATE INDEX "school_subscriptions_period_end_idx" ON "school_subscriptions"("period_end");
CREATE INDEX "school_subscriptions_trial_end_idx" ON "school_subscriptions"("trial_end");
CREATE TABLE "subscription_events" ("id" TEXT NOT NULL,"school_id" TEXT NOT NULL,"actor_id" TEXT NOT NULL,"action" TEXT NOT NULL,"reason" TEXT NOT NULL,"amount" INTEGER,"reference" TEXT,"before" JSONB,"after" JSONB,"created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "subscription_events_pkey" PRIMARY KEY ("id"), CONSTRAINT "subscription_events_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE INDEX "subscription_events_school_id_created_at_idx" ON "subscription_events"("school_id","created_at");
CREATE TABLE "subscription_reminders" ("id" TEXT NOT NULL,"school_id" TEXT NOT NULL,"period_end" TIMESTAMP(3) NOT NULL,"kind" TEXT NOT NULL,"recipient" TEXT NOT NULL,"status" TEXT NOT NULL DEFAULT 'PENDING',"attempts" INTEGER NOT NULL DEFAULT 0,"claim_expires_at" TIMESTAMP(3),"sent_at" TIMESTAMP(3),"created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updated_at" TIMESTAMP(3) NOT NULL,CONSTRAINT "subscription_reminders_pkey" PRIMARY KEY("id"),CONSTRAINT "subscription_reminders_school_id_fkey" FOREIGN KEY("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE UNIQUE INDEX "subscription_reminders_school_id_period_end_kind_recipient_key" ON "subscription_reminders"("school_id","period_end","kind","recipient");
CREATE INDEX "subscription_reminders_status_claim_expires_at_idx" ON "subscription_reminders"("status","claim_expires_at");
ALTER TABLE "gallery_photos" ADD COLUMN "size_bytes" INTEGER;
ALTER TABLE "announcements" ADD COLUMN "size_bytes" INTEGER;

ALTER TABLE "gallery_photos" ADD CONSTRAINT "gallery_photo_size_positive" CHECK ("size_bytes" IS NULL OR "size_bytes" > 0);
ALTER TABLE "announcements" ADD CONSTRAINT "announcement_size_positive" CHECK ("size_bytes" IS NULL OR "size_bytes" > 0);
