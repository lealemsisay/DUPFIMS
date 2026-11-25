-- Database-owned enforcement for Phase 1 leadership seat rules.
-- Historical records are retained; duplicate account rows are deactivated,
-- never deleted.

CREATE OR REPLACE FUNCTION phase1_history_score(targetUserId text)
RETURNS bigint
LANGUAGE sql
STABLE
AS $$
  SELECT
    (SELECT count(*) FROM "AuditLog" a WHERE a."actorId" = targetUserId) +
    (SELECT count(*) FROM "AccountRequestDecision" d WHERE d."actorId" = targetUserId) +
    (SELECT count(*) FROM "UserAccountRequest" q WHERE q."requesterId" = targetUserId) +
    (SELECT count(*) FROM "UserSession" s WHERE s."userId" = targetUserId);
$$;

-- The Secretary role remains exclusive in application code but is deliberately
-- excluded here so existing Secretary accounts with different campus scopes are
-- not altered by this structural migration.
CREATE OR REPLACE FUNCTION phase1_exclusive_role_names()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ARRAY[
    'Peace Forum President',
    'Peace Forum Vice President',
    'President''s Representative',
    'University President',
    'President''s Office Chairman'
  ]::text[];
$$;

CREATE OR REPLACE FUNCTION phase1_university_wide_role_names()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ARRAY[
    'Peace Forum President',
    'Peace Forum Vice President',
    'University President',
    'University Vice President',
    'President''s Office Chairman'
  ]::text[];
$$;

CREATE TEMP TABLE "phase1_leadership_cleanup" (
  "userId" text PRIMARY KEY,
  "roleId" text NOT NULL,
  "roleName" text NOT NULL,
  "username" text NOT NULL,
  "reason" text NOT NULL
);

-- Retain the configured current Peace Forum President account. This is an
-- explicit choice because it is the account used for current access; the older
-- account keeps its audit and approval history while being deactivated.
WITH keeper AS (
  SELECT ur."roleId", ur."userId"
  FROM "UserRole" ur
  JOIN "User" u ON u."id" = ur."userId"
  JOIN "Role" r ON r."id" = ur."roleId"
  WHERE u."username" = 'pfpresident'
    AND r."name" = 'Peace Forum President'
  LIMIT 1
)
INSERT INTO "phase1_leadership_cleanup"
  ("userId", "roleId", "roleName", "username", "reason")
SELECT ur."userId", ur."roleId", 'Peace Forum President', u."username",
       'Duplicate Peace Forum President deactivated; current pfpresident account retained and historical records preserved'
FROM "UserRole" ur
JOIN "User" u ON u."id" = ur."userId"
JOIN keeper k ON k."roleId" = ur."roleId"
WHERE ur."userId" <> k."userId"
ON CONFLICT ("userId") DO NOTHING;

-- Any remaining duplicate holders of the other single-seat roles are ranked by
-- active status, historical activity, login history, and creation order.
WITH ranked AS (
  SELECT
    ur."userId",
    ur."roleId",
    r."name" AS "roleName",
    u."username",
    row_number() OVER (
      PARTITION BY ur."roleId"
      ORDER BY
        (u."status" = 'ACTIVE') DESC,
        phase1_history_score(ur."userId") DESC,
        (u."lastLoginAt" IS NOT NULL) DESC,
        u."createdAt" ASC,
        ur."userId" ASC
    ) AS rank
  FROM "UserRole" ur
  JOIN "User" u ON u."id" = ur."userId"
  JOIN "Role" r ON r."id" = ur."roleId"
  WHERE r."name" = ANY(phase1_exclusive_role_names())
    AND r."name" <> 'Peace Forum President'
)
INSERT INTO "phase1_leadership_cleanup"
  ("userId", "roleId", "roleName", "username", "reason")
SELECT "userId", "roleId", "roleName", "username",
       'Duplicate single-seat leadership account deactivated; historical records preserved'
FROM ranked
WHERE rank > 1
ON CONFLICT ("userId") DO NOTHING;

-- More than five University Vice President accounts are never valid. Prefer
-- the five accounts that hold a configured position.
WITH ranked AS (
  SELECT
    ur."userId",
    ur."roleId",
    'University Vice President'::text AS "roleName",
    u."username",
    row_number() OVER (
      ORDER BY
        (p."assignedUserId" IS NOT NULL) DESC,
        (u."status" = 'ACTIVE') DESC,
        phase1_history_score(ur."userId") DESC,
        u."createdAt" ASC,
        ur."userId" ASC
    ) AS rank
  FROM "UserRole" ur
  JOIN "User" u ON u."id" = ur."userId"
  JOIN "Role" r ON r."id" = ur."roleId"
  LEFT JOIN "UniversityVicePresidentPosition" p ON p."assignedUserId" = ur."userId"
  WHERE r."name" = 'University Vice President'
)
INSERT INTO "phase1_leadership_cleanup"
  ("userId", "roleId", "roleName", "username", "reason")
SELECT "userId", "roleId", "roleName", "username",
       'Excess University Vice President account deactivated; the five configured positions are preserved'
FROM ranked
WHERE rank > 5
ON CONFLICT ("userId") DO NOTHING;

INSERT INTO "AuditLog"
  ("id", "actorId", "action", "entityType", "entityId", "detail", "createdAt")
SELECT
  md5(random()::text || clock_timestamp()::text),
  (SELECT "id" FROM "User" WHERE "username" = 'systemadmin'),
  'DUPLICATE_LEADERSHIP_ACCOUNT_DEACTIVATED',
  'User',
  t."userId",
  jsonb_build_object(
    'username', t."username",
    'role', t."roleName",
    'reason', t."reason"
  ),
  now()
FROM "phase1_leadership_cleanup" t;

WITH removed AS (
  DELETE FROM "UserCampus" uc
  USING "UserRole" ur, "Role" r
  WHERE uc."userId" = ur."userId"
    AND ur."roleId" = r."id"
    AND r."name" = ANY(phase1_university_wide_role_names())
  RETURNING uc."userId", uc."campusId"
)
INSERT INTO "AuditLog"
  ("id", "actorId", "action", "entityType", "entityId", "detail", "createdAt")
SELECT
  md5(random()::text || clock_timestamp()::text),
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

UPDATE "UniversityVicePresidentPosition" p
SET "assignedUserId" = NULL, "updatedAt" = now()
FROM "phase1_leadership_cleanup" t
WHERE p."assignedUserId" = t."userId"
  AND t."roleName" = 'University Vice President';

DELETE FROM "UserSession" s
USING "phase1_leadership_cleanup" t
WHERE s."userId" = t."userId";

DELETE FROM "UserRole" ur
USING "phase1_leadership_cleanup" t
WHERE ur."userId" = t."userId"
  AND ur."roleId" = t."roleId";

UPDATE "User" u
SET "status" = 'INACTIVE', "updatedAt" = now()
FROM "phase1_leadership_cleanup" t
WHERE u."id" = t."userId";

UPDATE "UserRole" ur
SET "exclusiveKey" = ur."roleId"
FROM "Role" r
WHERE ur."roleId" = r."id"
  AND r."name" = ANY(phase1_exclusive_role_names());

UPDATE "UserRole" ur
SET "exclusiveKey" = NULL
FROM "Role" r
WHERE ur."roleId" = r."id"
  AND NOT (r."name" = ANY(phase1_exclusive_role_names()))
  AND ur."exclusiveKey" IS NOT NULL;

-- Make the exclusive key database-owned so the existing unique index cannot be
-- bypassed by legacy or direct insert paths.
CREATE OR REPLACE FUNCTION enforce_phase1_user_role_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Role" r
    WHERE r."id" = NEW."roleId"
      AND r."name" = ANY(phase1_exclusive_role_names())
  ) THEN
    NEW."exclusiveKey" := NEW."roleId";
  ELSE
    NEW."exclusiveKey" := NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM "Role" r
    WHERE r."id" = NEW."roleId"
      AND r."name" = ANY(phase1_university_wide_role_names())
  ) AND EXISTS (
    SELECT 1 FROM "UserCampus" uc
    WHERE uc."userId" = NEW."userId"
  ) THEN
    RAISE EXCEPTION 'University-wide leadership roles cannot be assigned to a single campus.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "UserRole_phase1_rules" ON "UserRole";
CREATE TRIGGER "UserRole_phase1_rules"
BEFORE INSERT OR UPDATE OF "roleId", "userId", "exclusiveKey" ON "UserRole"
FOR EACH ROW EXECUTE FUNCTION enforce_phase1_user_role_rules();

CREATE OR REPLACE FUNCTION enforce_phase1_university_wide_campus()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "UserRole" ur
    JOIN "Role" r ON r."id" = ur."roleId"
    WHERE ur."userId" = NEW."userId"
      AND r."name" = ANY(phase1_university_wide_role_names())
  ) THEN
    RAISE EXCEPTION 'University-wide leadership roles cannot be assigned to a single campus.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "UserCampus_phase1_university_wide" ON "UserCampus";
CREATE TRIGGER "UserCampus_phase1_university_wide"
BEFORE INSERT OR UPDATE OF "userId" ON "UserCampus"
FOR EACH ROW EXECUTE FUNCTION enforce_phase1_university_wide_campus();

ALTER TABLE "UniversityVicePresidentPosition"
ADD CONSTRAINT "UniversityVicePresidentPosition_positionNumber_check"
CHECK ("positionNumber" BETWEEN 1 AND 5);

CREATE OR REPLACE FUNCTION enforce_phase1_five_vp_positions()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (SELECT count(*) FROM "UniversityVicePresidentPosition") <> 5 THEN
    RAISE EXCEPTION 'Exactly five University Vice President positions are required.';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "UniversityVicePresidentPosition_five_rows" ON "UniversityVicePresidentPosition";
CREATE CONSTRAINT TRIGGER "UniversityVicePresidentPosition_five_rows"
AFTER INSERT OR DELETE ON "UniversityVicePresidentPosition"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_phase1_five_vp_positions();

DROP TABLE "phase1_leadership_cleanup";
