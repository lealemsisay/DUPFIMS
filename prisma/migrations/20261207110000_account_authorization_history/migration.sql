-- Phase 1 Req 2: permanent authorization history.
-- Additive columns record the status transition for each decision, and the
-- request relation is changed from CASCADE to RESTRICT so archiving or deleting
-- an account/request can never erase authorization history.
-- No existing rows are deleted or rewritten.

ALTER TABLE "AccountRequestDecision"
  ADD COLUMN IF NOT EXISTS "previousStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "newStatus" TEXT;

ALTER TABLE "AccountRequestDecision"
  DROP CONSTRAINT IF EXISTS "AccountRequestDecision_requestId_fkey";

ALTER TABLE "AccountRequestDecision"
  ADD CONSTRAINT "AccountRequestDecision_requestId_fkey"
  FOREIGN KEY ("requestId") REFERENCES "UserAccountRequest"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
