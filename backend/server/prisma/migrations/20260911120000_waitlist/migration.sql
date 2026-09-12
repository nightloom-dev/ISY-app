-- The waitlist (auth.ts:authenticate): a null admittedAt means the account
-- signed in but is not let in yet. Every account that exists before this
-- migration was already using ISY, so it is admitted as of its creation.
ALTER TABLE "User" ADD COLUMN "admittedAt" TIMESTAMP(3);
UPDATE "User" SET "admittedAt" = "createdAt";
