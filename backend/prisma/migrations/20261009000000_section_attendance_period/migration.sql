ALTER TABLE "exam_result_statuses"
    ADD COLUMN "attendance_start_date" TEXT,
    ADD COLUMN "attendance_end_date" TEXT,
    ADD COLUMN "attendance_saved_at" TIMESTAMP(3);
