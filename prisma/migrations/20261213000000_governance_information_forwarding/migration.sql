-- Additive governance migration for Information Flow forwarding & approval tracking.
-- Safe on existing databases: all new columns are nullable or have safe defaults.

ALTER TABLE "InformationSubmission"
  ADD COLUMN IF NOT EXISTS "approvedById" TEXT,
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "forwardedToLeadership" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "forwardedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "forwardedById" TEXT,
  ADD COLUMN IF NOT EXISTS "forwardNote" TEXT,
  ADD COLUMN IF NOT EXISTS "presidentApprovedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "presidentApprovedById" TEXT,
  ADD COLUMN IF NOT EXISTS "presidentApprovalNote" TEXT;

CREATE INDEX IF NOT EXISTS "InformationSubmission_forwardedToLeadership_presidentApprovedAt_idx"
  ON "InformationSubmission"("forwardedToLeadership", "presidentApprovedAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'InformationSubmission_approvedById_fkey'
  ) THEN
    ALTER TABLE "InformationSubmission"
      ADD CONSTRAINT "InformationSubmission_approvedById_fkey"
      FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'InformationSubmission_forwardedById_fkey'
  ) THEN
    ALTER TABLE "InformationSubmission"
      ADD CONSTRAINT "InformationSubmission_forwardedById_fkey"
      FOREIGN KEY ("forwardedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'InformationSubmission_presidentApprovedById_fkey'
  ) THEN
    ALTER TABLE "InformationSubmission"
      ADD CONSTRAINT "InformationSubmission_presidentApprovedById_fkey"
      FOREIGN KEY ("presidentApprovedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
