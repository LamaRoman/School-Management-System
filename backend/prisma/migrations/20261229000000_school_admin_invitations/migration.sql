CREATE TABLE "school_admin_invitations" (
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "school_admin_invitations_pkey" PRIMARY KEY ("user_id")
);

CREATE UNIQUE INDEX "school_admin_invitations_token_hash_key"
    ON "school_admin_invitations"("token_hash");

ALTER TABLE "school_admin_invitations"
    ADD CONSTRAINT "school_admin_invitations_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
