-- Phase 5: Student Information Management
CREATE TYPE "StudentSex" AS ENUM ('MALE', 'FEMALE', 'OTHER');
CREATE TYPE "CustomFieldType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'SELECT');

-- Extend the existing Student table. Defaults are only for backfilling legacy
-- rows; application code must validate every required field on write.
ALTER TABLE "Student"
    ADD COLUMN "sex" "StudentSex" NOT NULL DEFAULT 'OTHER',
    ADD COLUMN "phoneNumber" TEXT,
    ADD COLUMN "department" TEXT NOT NULL DEFAULT 'Unspecified',
    ADD COLUMN "program" TEXT NOT NULL DEFAULT 'Unspecified',
    ADD COLUMN "batch" TEXT,
    ADD COLUMN "academicYear" TEXT NOT NULL DEFAULT 'Unspecified',
    ADD COLUMN "yearOfStudy" INTEGER,
    ADD COLUMN "block" TEXT,
    ADD COLUMN "dormitory" TEXT,
    ADD COLUMN "room" TEXT,
    ADD COLUMN "userId" TEXT,
    ADD COLUMN "createdById" TEXT,
    ADD COLUMN "updatedById" TEXT;

ALTER TABLE "Student"
    ALTER COLUMN "sex" DROP DEFAULT,
    ALTER COLUMN "department" DROP DEFAULT,
    ALTER COLUMN "program" DROP DEFAULT,
    ALTER COLUMN "academicYear" DROP DEFAULT;

CREATE UNIQUE INDEX "Student_userId_key" ON "Student"("userId");
CREATE INDEX "Student_department_idx" ON "Student"("department");
CREATE INDEX "Student_academicYear_idx" ON "Student"("academicYear");
CREATE INDEX "Student_createdById_idx" ON "Student"("createdById");

ALTER TABLE "Student" ADD CONSTRAINT "Student_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Student" ADD CONSTRAINT "Student_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Student" ADD CONSTRAINT "Student_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "StudentHistory" (
    "id" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StudentHistory_recordId_createdAt_idx" ON "StudentHistory"("recordId", "createdAt");
CREATE INDEX "StudentHistory_actorId_createdAt_idx" ON "StudentHistory"("actorId", "createdAt");

ALTER TABLE "StudentHistory" ADD CONSTRAINT "StudentHistory_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentHistory" ADD CONSTRAINT "StudentHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "RegistrationCustomField" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" "CustomFieldType" NOT NULL DEFAULT 'TEXT',
    "options" TEXT[],
    "required" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RegistrationCustomField_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RegistrationCustomField_name_key" ON "RegistrationCustomField"("name");
CREATE INDEX "RegistrationCustomField_isActive_idx" ON "RegistrationCustomField"("isActive");

ALTER TABLE "RegistrationCustomField" ADD CONSTRAINT "RegistrationCustomField_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "CustomFieldAnswer" (
    "id" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CustomFieldAnswer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CustomFieldAnswer_fieldId_userId_key" ON "CustomFieldAnswer"("fieldId", "userId");
CREATE INDEX "CustomFieldAnswer_userId_idx" ON "CustomFieldAnswer"("userId");

ALTER TABLE "CustomFieldAnswer" ADD CONSTRAINT "CustomFieldAnswer_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "RegistrationCustomField"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CustomFieldAnswer" ADD CONSTRAINT "CustomFieldAnswer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
