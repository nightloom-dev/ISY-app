-- What one developer wants to hear about, kept next to the identity that
-- uploads the sessions (§10 covers the repository, this covers the person).
-- Nullable: an account that never set anything runs on the repository's config,
-- which is the same as running on the defaults.
ALTER TABLE "User" ADD COLUMN "settings" JSONB;
