-- Phase 1 Req 2: additive account authorization lifecycle.
-- Existing accounts keep their current status. Only NEW accounts created after
-- this migration start as PENDING_AUTHORIZATION. No users/roles/passwords/
-- sessions/audit records are removed or recreated. No backfill to ACTIVE.

ALTER TYPE "UserStatus" ADD VALUE IF NOT EXISTS 'PENDING_AUTHORIZATION';
ALTER TYPE "UserStatus" ADD VALUE IF NOT EXISTS 'REJECTED';

-- Permanent authorization history is preserved independently of account
-- archiving/management; account-request decisions are never cascade-deleted.
-- (AccountRequestDecision already FKs to UserAccountRequest; no change needed.)

-- Pending/rejected accounts can never be treated as active by status checks.
-- No data backfill is performed on existing users.
