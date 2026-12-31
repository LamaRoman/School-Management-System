CREATE TABLE "student_photo_cleanup" (
  "id" TEXT PRIMARY KEY,
  "school_id" TEXT NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "student_id" TEXT NOT NULL,
  "object_keys" TEXT[] NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "student_photo_cleanup_school_id_student_id_key" ON "student_photo_cleanup" ("school_id", "student_id");
CREATE INDEX "student_photo_cleanup_next_attempt_at_idx" ON "student_photo_cleanup" ("next_attempt_at");
