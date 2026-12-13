-- Additive migration for DUPFIMS governance, forwarding, and distribution metadata.
ALTER TABLE "DisciplinaryCase"
  ADD COLUMN IF NOT EXISTS "forwardedToPresidentAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "forwardedToPresidentById" TEXT,
  ADD COLUMN IF NOT EXISTS "forwardReason" TEXT;

CREATE INDEX IF NOT EXISTS "DisciplinaryCase_forwardedToPresidentAt_idx"
  ON "DisciplinaryCase"("forwardedToPresidentAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DisciplinaryCase_forwardedToPresidentById_fkey'
  ) THEN
    ALTER TABLE "DisciplinaryCase"
      ADD CONSTRAINT "DisciplinaryCase_forwardedToPresidentById_fkey"
      FOREIGN KEY ("forwardedToPresidentById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "InformationSubmission"
  ADD COLUMN IF NOT EXISTS "forwardedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "forwardedById" TEXT,
  ADD COLUMN IF NOT EXISTS "forwardNote" TEXT,
  ADD COLUMN IF NOT EXISTS "presidentApprovedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "presidentApprovedById" TEXT,
  ADD COLUMN IF NOT EXISTS "distributedToUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE INDEX IF NOT EXISTS "InformationSubmission_forwardedAt_idx"
  ON "InformationSubmission"("forwardedAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'InformationSubmission_forwardedById_fkey'
  ) THEN
    ALTER TABLE "InformationSubmission"
      ADD CONSTRAINT "InformationSubmission_forwardedById_fkey"
      FOREIGN KEY ("forwardedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'InformationSubmission_presidentApprovedById_fkey'
  ) THEN
    ALTER TABLE "InformationSubmission"
      ADD CONSTRAINT "InformationSubmission_presidentApprovedById_fkey"
      FOREIGN KEY ("presidentApprovedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Reconcile Phase 10 split approval & governance permissions idempotently after 20261208120000.
INSERT INTO "Permission" ("id", "key", "description")
VALUES (gen_random_uuid()::text, 'campuses:manage', 'Create, edit, and activate or deactivate campuses.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p ON p."key" = 'users:approve'
WHERE r."name" IN ('President''s Office Chairman', 'University President')
ON CONFLICT DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p ON p."key" IN ('users:read', 'users:manage', 'campuses:manage')
WHERE r."name" = 'University President'
ON CONFLICT DO NOTHING;

DELETE FROM "RolePermission" rp
USING "Role" r, "Permission" p
WHERE rp."roleId" = r."id"
  AND rp."permissionId" = p."id"
  AND p."key" = 'users:request'
  AND r."name" IN ('Peace Forum Vice President', 'Secretary', 'President''s Office Chairman');
