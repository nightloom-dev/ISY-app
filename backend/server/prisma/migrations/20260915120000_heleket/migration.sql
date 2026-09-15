-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "renewsAt" TIMESTAMP(3),
ADD COLUMN     "seats" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Payment_externalId_key" ON "Payment"("externalId");
