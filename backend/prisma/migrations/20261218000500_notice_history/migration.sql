-- AlterTable
ALTER TABLE "fee_notices" ADD COLUMN     "cancelled_at" TIMESTAMP(3),
ADD COLUMN     "due_date" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "fee_payments" ADD COLUMN     "notice_version" INTEGER;

-- CreateTable
CREATE TABLE "fee_notice_revisions" (
    "id" TEXT NOT NULL,
    "notice_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_notice_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fee_notice_revisions_notice_id_version_key" ON "fee_notice_revisions"("notice_id", "version");

-- CreateIndex
CREATE INDEX "fee_notices_school_id_academic_year_id_issued_at_idx" ON "fee_notices"("school_id", "academic_year_id", "issued_at");

-- AddForeignKey
ALTER TABLE "fee_notice_revisions" ADD CONSTRAINT "fee_notice_revisions_notice_id_fkey" FOREIGN KEY ("notice_id") REFERENCES "fee_notices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

