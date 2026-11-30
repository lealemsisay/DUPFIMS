-- CreateEnum
CREATE TYPE "InformationPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "InformationStatus" ADD VALUE 'RETURNED';
ALTER TYPE "InformationStatus" ADD VALUE 'DETAILS_REQUESTED';
ALTER TYPE "InformationStatus" ADD VALUE 'APPROVED';
ALTER TYPE "InformationStatus" ADD VALUE 'REJECTED';

-- DropIndex
DROP INDEX "UserRole_exclusiveKey_key";

-- AlterTable
ALTER TABLE "InformationSubmission" ADD COLUMN     "category" TEXT NOT NULL DEFAULT 'General',
ADD COLUMN     "priority" "InformationPriority" NOT NULL DEFAULT 'NORMAL';

-- CreateTable
CREATE TABLE "InformationHistory" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InformationHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InformationHistory_submissionId_createdAt_idx" ON "InformationHistory"("submissionId", "createdAt");

-- CreateIndex
CREATE INDEX "InformationHistory_actorId_createdAt_idx" ON "InformationHistory"("actorId", "createdAt");

-- AddForeignKey
ALTER TABLE "InformationHistory" ADD CONSTRAINT "InformationHistory_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "InformationSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InformationHistory" ADD CONSTRAINT "InformationHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
