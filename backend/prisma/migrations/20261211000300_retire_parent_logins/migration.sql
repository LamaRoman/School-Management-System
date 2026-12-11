-- Retain legacy user IDs and family links for historical records.
UPDATE "users"
SET "is_active" = false
WHERE "role" = 'PARENT' AND "is_active" = true;
