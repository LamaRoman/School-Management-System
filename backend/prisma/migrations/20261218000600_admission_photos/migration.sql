-- CreateTable
CREATE TABLE "admission_photos" (
    "admission_id" TEXT NOT NULL,
    "photo" TEXT NOT NULL,

    CONSTRAINT "admission_photos_pkey" PRIMARY KEY ("admission_id")
);

-- AddForeignKey
ALTER TABLE "admission_photos" ADD CONSTRAINT "admission_photos_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

