ALTER TABLE "report_card_settings" DROP CONSTRAINT "report_card_settings_design_check";
ALTER TABLE "report_card_settings" ADD CONSTRAINT "report_card_settings_design_check" CHECK ("design" IN ('DESIGN_1', 'DESIGN_2', 'MODERN_ACADEMIC', 'REFINED_CLASSIC'));
