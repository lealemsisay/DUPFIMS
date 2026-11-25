-- CreateIndex
-- Enforces at most one active assignment per exclusive leadership role by
-- storing the roleId in a nullable unique column.
CREATE UNIQUE INDEX "UserRole_exclusiveKey_key" ON "UserRole"("exclusiveKey");

-- Add the President's Office Chairman role (exactly one account; university-wide).
INSERT INTO "Role" ("id", "name", "description", "isGlobal", "createdAt", "updatedAt")
SELECT md5(random()::text || clock_timestamp()::text),
       'President''s Office Chairman',
       'Chairs the University President''s office.',
       true,
       now(),
       now()
WHERE NOT EXISTS (SELECT 1 FROM "Role" WHERE "name" = 'President''s Office Chairman');

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p
  ON p."key" IN ('dashboard:read', 'information:read', 'notifications:read', 'messages:read', 'reports:read')
WHERE r."name" = 'President''s Office Chairman'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Backfill the exclusive key for existing exclusive-role assignments. Every
-- exclusive role currently has at most one account, so the unique index
-- accepts the backfill. No-op on fresh databases.
UPDATE "UserRole" ur
SET "exclusiveKey" = ur."roleId"
FROM "Role" r
WHERE ur."roleId" = r."id"
  AND r."name" IN ('Peace Forum President',
                   'Peace Forum Vice President',
                   'Secretary',
                   'President''s Representative',
                   'University President',
                   'President''s Office Chairman');

-- Convert one existing President's Office Staff account into the single
-- President's Office Chairman account, keeping its identity and credentials.
-- Guarded: only runs while no Chairman exists and the account still holds the
-- staff role. No-op on fresh databases.
INSERT INTO "AuditLog" ("id", "actorId", "action", "entityType", "entityId", "detail", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text),
       (SELECT "id" FROM "User" WHERE "username" = 'systemadmin'),
       'PRESIDENTS_OFFICE_CHAIRMAN_ASSIGNED',
       'User',
       u."id",
       jsonb_build_object(
         'username', 'office1',
         'reason', 'Retained the existing President''s Office account as the single Chairman',
         'previousRole', 'President''s Office Staff'
       ),
       now()
FROM "User" u
WHERE u."username" = 'office1'
  AND EXISTS (
    SELECT 1 FROM "UserRole" ur
    JOIN "Role" r ON ur."roleId" = r."id"
    WHERE ur."userId" = u."id" AND r."name" = 'President''s Office Staff'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "UserRole" ur2
    JOIN "Role" r2 ON ur2."roleId" = r2."id"
    WHERE r2."name" = 'President''s Office Chairman'
  );

INSERT INTO "UserRole" ("userId", "roleId", "exclusiveKey")
SELECT u."id", r."id", r."id"
FROM "User" u
JOIN "Role" r ON r."name" = 'President''s Office Chairman'
WHERE u."username" = 'office1'
  AND NOT EXISTS (
    SELECT 1 FROM "UserRole" ur2
    JOIN "Role" r2 ON ur2."roleId" = r2."id"
    WHERE r2."name" = 'President''s Office Chairman'
  );

DELETE FROM "UserRole" ur
USING "User" u, "Role" r
WHERE u."username" = 'office1'
  AND ur."userId" = u."id"
  AND ur."roleId" = r."id"
  AND r."name" = 'President''s Office Staff';

-- Remove the erroneous sixth University Vice President account. It never held
-- a position, never logged in, and has no dependent records. Guarded: only
-- deleted when the account holds no assigned position. No-op on fresh
-- databases.
INSERT INTO "AuditLog" ("id", "actorId", "action", "entityType", "entityId", "detail", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text),
       (SELECT "id" FROM "User" WHERE "username" = 'systemadmin'),
       'DUPLICATE_UNIVERSITY_VICE_PRESIDENT_REMOVED',
       'User',
       u."id",
       jsonb_build_object(
         'username', 'vpfinance',
         'reason', 'Erroneous sixth University Vice President account without an assigned position; removed to restore the five-position structure',
         'heldPosition', false
       ),
       now()
FROM "User" u
WHERE u."username" = 'vpfinance'
  AND NOT EXISTS (
    SELECT 1 FROM "UniversityVicePresidentPosition" p
    WHERE p."assignedUserId" = u."id"
  );

DELETE FROM "User" u
WHERE u."username" = 'vpfinance'
  AND NOT EXISTS (
    SELECT 1 FROM "UniversityVicePresidentPosition" p
    WHERE p."assignedUserId" = u."id"
  );

-- University-wide leadership roles serve all campuses: remove individual
-- campus assignments so these accounts display and act university-wide.
-- Runs after the Chairman conversion so the converted account is included.
-- No-op on fresh databases.
WITH removed AS (
  DELETE FROM "UserCampus" uc
  USING "UserRole" ur, "Role" r
  WHERE uc."userId" = ur."userId"
    AND ur."roleId" = r."id"
    AND r."name" IN ('Peace Forum President',
                     'Peace Forum Vice President',
                     'University President',
                     'University Vice President',
                     'President''s Office Chairman')
  RETURNING uc."userId", uc."campusId"
)
INSERT INTO "AuditLog" ("id", "actorId", "action", "entityType", "entityId", "detail", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text),
       (SELECT "id" FROM "User" WHERE "username" = 'systemadmin'),
       'CAMPUS_ASSIGNMENT_CLEARED_UNIVERSITY_WIDE',
       'User',
       rm."userId",
       jsonb_build_object(
         'reason', 'University-wide leadership serves all campuses',
         'previousCampusId', rm."campusId"
       ),
       now()
FROM removed rm;
