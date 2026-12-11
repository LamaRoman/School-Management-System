ALTER TABLE "report_card_settings"
  ADD COLUMN "design" TEXT NOT NULL DEFAULT 'DESIGN_1',
  ADD CONSTRAINT "report_card_settings_design_check" CHECK ("design" IN ('DESIGN_1', 'DESIGN_2'));
