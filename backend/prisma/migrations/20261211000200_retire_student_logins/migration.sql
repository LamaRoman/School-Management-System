-- Retain legacy user IDs for references to historical activity.
UPDATE "users"
SET "is_active" = false
WHERE "role" = 'STUDENT' AND "is_active" = true;
