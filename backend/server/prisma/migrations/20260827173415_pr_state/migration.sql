-- AlterTable
ALTER TABLE "Session" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- CreateTable
CREATE TABLE "PrState" (
    "repoFullName" TEXT NOT NULL,
    "prNumber" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrState_pkey" PRIMARY KEY ("repoFullName","prNumber")
);
