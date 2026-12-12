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
