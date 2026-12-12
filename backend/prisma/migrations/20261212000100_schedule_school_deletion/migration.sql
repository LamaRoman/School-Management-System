ALTER TABLE "schools" ADD COLUMN "delete_after" TIMESTAMP(3);
ALTER TABLE "schools" ADD CONSTRAINT "schools_pending_deletion_inactive"
  CHECK ("delete_after" IS NULL OR NOT "is_active");
CREATE INDEX "schools_delete_after_idx" ON "schools"("delete_after");
