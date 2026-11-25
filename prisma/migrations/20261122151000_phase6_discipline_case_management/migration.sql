ALTER TABLE "DisciplinaryCase"
ADD COLUMN "caseType" TEXT NOT NULL DEFAULT 'General',
ADD COLUMN "notes" TEXT,
ADD COLUMN "location" TEXT NOT NULL DEFAULT 'Not specified',
ADD COLUMN "incidentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "reportedBy" TEXT NOT NULL DEFAULT 'Not specified',
ADD COLUMN "reportedByPhone" TEXT,
ADD COLUMN "findings" TEXT,
ADD COLUMN "decision" TEXT,
ADD COLUMN "reopenReason" TEXT,
ADD COLUMN "assignedAt" TIMESTAMP(3),
ADD COLUMN "resolvedAt" TIMESTAMP(3),
ADD COLUMN "createdById" TEXT,
ADD COLUMN "updatedById" TEXT;

UPDATE "DisciplinaryCase" SET "status" = 'REGISTERED' WHERE "status" = 'OPEN';
UPDATE "DisciplinaryCase" SET "status" = 'ARCHIVED' WHERE "status" = 'CLOSED';

ALTER TABLE "DisciplinaryCase" ALTER COLUMN "status" SET DEFAULT 'REGISTERED';

CREATE TABLE "CaseHistory" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CaseHistory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CaseEvidence" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CaseEvidence_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CaseInvestigator" (
    "caseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assignedById" TEXT,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CaseInvestigator_pkey" PRIMARY KEY ("caseId","userId")
);

CREATE INDEX "DisciplinaryCase_caseType_idx" ON "DisciplinaryCase"("caseType");
CREATE INDEX "DisciplinaryCase_incidentDate_idx" ON "DisciplinaryCase"("incidentDate");
CREATE INDEX "DisciplinaryCase_createdById_idx" ON "DisciplinaryCase"("createdById");
CREATE INDEX "CaseHistory_caseId_createdAt_idx" ON "CaseHistory"("caseId", "createdAt");
CREATE INDEX "CaseHistory_actorId_createdAt_idx" ON "CaseHistory"("actorId", "createdAt");
CREATE INDEX "CaseEvidence_caseId_createdAt_idx" ON "CaseEvidence"("caseId", "createdAt");
CREATE INDEX "CaseInvestigator_userId_idx" ON "CaseInvestigator"("userId");

ALTER TABLE "DisciplinaryCase" ADD CONSTRAINT "DisciplinaryCase_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DisciplinaryCase" ADD CONSTRAINT "DisciplinaryCase_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CaseHistory" ADD CONSTRAINT "CaseHistory_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "DisciplinaryCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CaseHistory" ADD CONSTRAINT "CaseHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CaseEvidence" ADD CONSTRAINT "CaseEvidence_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "DisciplinaryCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CaseEvidence" ADD CONSTRAINT "CaseEvidence_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CaseInvestigator" ADD CONSTRAINT "CaseInvestigator_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "DisciplinaryCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CaseInvestigator" ADD CONSTRAINT "CaseInvestigator_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CaseInvestigator" ADD CONSTRAINT "CaseInvestigator_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
