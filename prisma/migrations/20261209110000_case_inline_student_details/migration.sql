-- Disciplinary cases may now be registered for students who are not present in
-- the student database. The case keeps an optional link to an existing student
-- plus the student details entered by the registrar. Existing rows and links are
-- preserved; no rows are deleted or rewritten.

ALTER TABLE "DisciplinaryCase" DROP CONSTRAINT IF EXISTS "DisciplinaryCase_studentId_campusId_fkey";

ALTER TABLE "DisciplinaryCase" ALTER COLUMN "studentId" DROP NOT NULL;

ALTER TABLE "DisciplinaryCase"
  ADD COLUMN IF NOT EXISTS "studentName" TEXT,
  ADD COLUMN IF NOT EXISTS "studentNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "studentPhone" TEXT,
  ADD COLUMN IF NOT EXISTS "studentSex" "StudentSex",
  ADD COLUMN IF NOT EXISTS "studentBlock" TEXT,
  ADD COLUMN IF NOT EXISTS "studentDormitory" TEXT;

ALTER TABLE "DisciplinaryCase"
  ADD CONSTRAINT "DisciplinaryCase_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "DisciplinaryCase_studentNumber_idx" ON "DisciplinaryCase"("studentNumber");

-- Backfill the inline snapshot for links that already exist so old cases keep
-- showing their student details even if the linked record is later removed.
UPDATE "DisciplinaryCase" AS c
SET "studentName" = s."fullName",
    "studentNumber" = s."studentId",
    "studentPhone" = s."phoneNumber",
    "studentSex" = s."sex",
    "studentBlock" = s."block",
    "studentDormitory" = s."dormitory"
FROM "Student" AS s
WHERE c."studentId" = s."id"
  AND c."studentName" IS NULL;
