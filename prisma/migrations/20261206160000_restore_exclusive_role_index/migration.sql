-- The information-submission migration dropped the unique index that powers
-- the database-owned exclusive leadership seat enforcement. Recreate it so a
-- second Peace Forum President, Vice President, Representative, University
-- President, or President's Office Chairman cannot be assigned directly.
CREATE UNIQUE INDEX IF NOT EXISTS "UserRole_exclusiveKey_key" ON "UserRole"("exclusiveKey");
