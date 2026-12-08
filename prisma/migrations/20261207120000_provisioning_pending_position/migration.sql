-- Phase 1A additive: preserve requested University Vice President position
-- for provisioning-created pending accounts. Existing rows get NULL; nothing
-- is removed or recreated. Position assignment happens only on approval.

ALTER TABLE "UserAccountRequest"
  ADD COLUMN IF NOT EXISTS "positionId" TEXT;
