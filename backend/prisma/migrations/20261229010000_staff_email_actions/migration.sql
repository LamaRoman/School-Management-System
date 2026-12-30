ALTER TABLE "users"
    ADD COLUMN "email_verified_at" TIMESTAMP(3),
    ADD COLUMN "needs_manual_password_setup" BOOLEAN NOT NULL DEFAULT false;

UPDATE "users" AS u
SET "needs_manual_password_setup" = true
FROM "school_admin_invitations" AS i
WHERE i."user_id" = u."id" AND u."role" = 'ADMIN' AND NOT u."is_active";

DROP TABLE "school_admin_invitations";

CREATE TYPE "StaffEmailActionKind" AS ENUM ('VERIFY_EMAIL', 'RESET_PASSWORD');

CREATE TABLE "staff_email_actions" (
    "user_id" TEXT NOT NULL,
    "kind" "StaffEmailActionKind" NOT NULL,
    "email" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "session_version" INTEGER NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "staff_email_actions_pkey" PRIMARY KEY ("user_id", "kind"),
    CONSTRAINT "staff_email_actions_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "staff_email_actions_token_hash_key" ON "staff_email_actions"("token_hash");
CREATE INDEX "staff_email_actions_expires_at_idx" ON "staff_email_actions"("expires_at");
