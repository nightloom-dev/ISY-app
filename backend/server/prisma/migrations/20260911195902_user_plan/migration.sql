-- The plan a person is on, and the two numbers a plan comes with.
--
-- `plan` is a string rather than an enum because plans will be added faster than
-- a migration per plan is worth; `parseTier` reads anything it does not know as
-- `free`, so an unknown value degrades to the smaller entitlement. The default
-- fills every existing row, which is why this needs no backfill step on deploy.
--
-- `balanceUsd` and `renewsAt` are a shop window until a payment provider exists:
-- nothing writes them yet. They live on `User` rather than in a `Billing` table
-- because there are no transactions and no history to keep — the table arrives
-- with the provider and takes these columns with it.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "balanceUsd" DECIMAL(12,4),
ADD COLUMN     "plan" TEXT NOT NULL DEFAULT 'free',
ADD COLUMN     "renewsAt" TIMESTAMP(3);
