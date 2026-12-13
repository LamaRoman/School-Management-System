ALTER TABLE "stock_items" ALTER COLUMN "unit" DROP NOT NULL;

-- Old item forms accepted counts such as "500" in the unit field.
UPDATE "stock_items"
SET "unit" = NULL
WHERE btrim("unit") = '' OR btrim("unit") ~ '^[0-9]+([.,][0-9]+)?$';
