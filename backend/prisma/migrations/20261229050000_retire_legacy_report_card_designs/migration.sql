-- Keep the existing school preference where it already points to A/B.
-- Convert the two retired choices to their approved replacement, atomically.
BEGIN;
UPDATE "report_card_settings" SET "design" = CASE "design"
  WHEN 'DESIGN_1' THEN 'MODERN_ACADEMIC'
  WHEN 'DESIGN_2' THEN 'REFINED_CLASSIC'
  ELSE "design" END
WHERE "design" IN ('DESIGN_1', 'DESIGN_2');
ALTER TABLE "report_card_settings" ALTER COLUMN "design" SET DEFAULT 'MODERN_ACADEMIC';
ALTER TABLE "report_card_settings" DROP CONSTRAINT "report_card_settings_design_check";
ALTER TABLE "report_card_settings" ADD CONSTRAINT "report_card_settings_design_check"
  CHECK ("design" IN ('MODERN_ACADEMIC', 'REFINED_CLASSIC'));
COMMIT;
