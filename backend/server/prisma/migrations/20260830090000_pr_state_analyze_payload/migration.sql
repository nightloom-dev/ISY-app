-- AlterTable
ALTER TABLE "PrState" ADD COLUMN "branch" TEXT,
ADD COLUMN "analyzePayload" JSONB;

-- CreateIndex
CREATE INDEX "PrState_repoFullName_branch_idx" ON "PrState"("repoFullName", "branch");
