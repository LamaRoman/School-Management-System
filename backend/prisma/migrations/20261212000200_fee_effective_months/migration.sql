ALTER TABLE "fee_structures" ADD COLUMN "month_changes" JSONB;
ALTER TABLE "student_fee_overrides" ADD COLUMN "month_changes" JSONB;
ALTER TABLE "student_fee_assignments" ADD COLUMN "month_changes" JSONB;
