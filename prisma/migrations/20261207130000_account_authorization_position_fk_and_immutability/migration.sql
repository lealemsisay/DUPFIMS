-- Phase 1A additive: index and restrict FK for UserAccountRequest.positionId,
-- plus DB-level immutability enforcement for AccountRequestDecision so
-- authorization history can never be updated or deleted. No backfill or reset.

CREATE INDEX IF NOT EXISTS "UserAccountRequest_positionId_idx"
  ON "UserAccountRequest"("positionId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'UserAccountRequest_positionId_fkey'
  ) THEN
    ALTER TABLE "UserAccountRequest"
      ADD CONSTRAINT "UserAccountRequest_positionId_fkey"
      FOREIGN KEY ("positionId")
      REFERENCES "UniversityVicePresidentPosition"("id")
      ON DELETE RESTRICT
      ON UPDATE CASCADE;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION prevent_account_request_decision_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Account authorization decisions are immutable.';
END;
$$;

DROP TRIGGER IF EXISTS "AccountRequestDecision_immutable" ON "AccountRequestDecision";

CREATE TRIGGER "AccountRequestDecision_immutable"
BEFORE UPDATE OR DELETE ON "AccountRequestDecision"
FOR EACH ROW EXECUTE FUNCTION prevent_account_request_decision_mutation();
