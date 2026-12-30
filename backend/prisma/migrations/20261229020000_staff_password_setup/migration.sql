ALTER TYPE "StaffEmailActionKind" ADD VALUE 'SET_PASSWORD';

ALTER TABLE "users"
    ADD COLUMN "staff_password_setup_pending" BOOLEAN NOT NULL DEFAULT false;
