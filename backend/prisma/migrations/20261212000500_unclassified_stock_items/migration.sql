ALTER TABLE "stock_items"
  ALTER COLUMN "category_id" DROP NOT NULL,
  ADD COLUMN "group_id" TEXT,
  ADD CONSTRAINT "stock_items_single_classification_check"
    CHECK ("category_id" IS NULL OR "group_id" IS NULL),
  ADD CONSTRAINT "stock_items_school_id_group_id_fkey"
    FOREIGN KEY ("school_id", "group_id") REFERENCES "stock_groups"("school_id", "id")
    ON DELETE NO ACTION ON UPDATE CASCADE;
