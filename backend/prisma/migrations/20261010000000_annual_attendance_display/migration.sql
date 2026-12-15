ALTER TABLE "report_card_settings"
    ADD COLUMN "show_annual_attendance" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "exam_attendances"
    ALTER COLUMN "cumulative_present" DROP NOT NULL,
    ALTER COLUMN "cumulative_total" DROP NOT NULL;
