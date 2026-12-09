-- Additive: case forwarding to University President / Vice Presidents and
-- PF-President-only soft deletion. No existing row is deleted or rewritten.

ALTER TABLE "DisciplinaryCase"
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD COLUMN "deletedById" TEXT;

CREATE INDEX "DisciplinaryCase_deletedAt_idx" ON "DisciplinaryCase"("deletedAt");

ALTER TABLE "DisciplinaryCase"
  ADD CONSTRAINT "DisciplinaryCase_deletedById_fkey"
  FOREIGN KEY ("deletedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "CaseForward" (
  "id" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "forwardedById" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "note" TEXT,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CaseForward_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CaseForward_caseId_recipientId_key"
  ON "CaseForward"("caseId", "recipientId");
CREATE INDEX "CaseForward_recipientId_createdAt_idx"
  ON "CaseForward"("recipientId", "createdAt");
CREATE INDEX "CaseForward_caseId_idx" ON "CaseForward"("caseId");

ALTER TABLE "CaseForward"
  ADD CONSTRAINT "CaseForward_caseId_fkey"
  FOREIGN KEY ("caseId") REFERENCES "DisciplinaryCase"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CaseForward"
  ADD CONSTRAINT "CaseForward_forwardedById_fkey"
  FOREIGN KEY ("forwardedById") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CaseForward"
  ADD CONSTRAINT "CaseForward_recipientId_fkey"
  FOREIGN KEY ("recipientId") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Forwarded-case read permission for the University President and Vice
-- Presidents. Additive grants only; no existing grant is removed.
INSERT INTO "Permission" ("id", "key", "description")
VALUES (
  'case_forwarded_read_permission',
  'case:forwarded:read',
  'View disciplinary cases forwarded by the Peace Forum President.'
)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p ON p."key" = 'case:forwarded:read'
WHERE r."name" IN ('University President', 'University Vice President')
ON CONFLICT DO NOTHING;
