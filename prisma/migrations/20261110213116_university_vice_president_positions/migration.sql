-- CreateTable
CREATE TABLE "UniversityVicePresidentPosition" (
    "id" TEXT NOT NULL,
    "positionNumber" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "assignedUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UniversityVicePresidentPosition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UniversityVicePresidentPosition_positionNumber_key" ON "UniversityVicePresidentPosition"("positionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "UniversityVicePresidentPosition_assignedUserId_key" ON "UniversityVicePresidentPosition"("assignedUserId");

-- CreateIndex
CREATE INDEX "UniversityVicePresidentPosition_isActive_idx" ON "UniversityVicePresidentPosition"("isActive");

-- AddForeignKey
ALTER TABLE "UniversityVicePresidentPosition" ADD CONSTRAINT "UniversityVicePresidentPosition_assignedUserId_fkey" FOREIGN KEY ("assignedUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Consolidate the five numbered "University Vice President N" roles into a single
-- "University Vice President" role. The official position title is now separate
-- configurable data stored on UniversityVicePresidentPosition.
INSERT INTO "Role" ("id", "name", "description", "isGlobal", "createdAt", "updatedAt")
SELECT md5(random()::text || clock_timestamp()::text),
       'University Vice President',
       'University Vice President account; the official position title is configured per position.',
       true,
       now(),
       now()
WHERE NOT EXISTS (SELECT 1 FROM "Role" WHERE "name" = 'University Vice President');

-- Carry over the permissions of the numbered placeholder roles.
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT (SELECT "id" FROM "Role" WHERE "name" = 'University Vice President'), rp."permissionId"
FROM "RolePermission" rp
JOIN "Role" r ON r."id" = rp."roleId"
WHERE r."name" = 'University Vice President 1'
ON CONFLICT DO NOTHING;

-- Move existing account assignments onto the consolidated role.
INSERT INTO "UserRole" ("userId", "roleId")
SELECT DISTINCT ur."userId", (SELECT "id" FROM "Role" WHERE "name" = 'University Vice President')
FROM "UserRole" ur
JOIN "Role" r ON r."id" = ur."roleId"
WHERE r."name" IN ('University Vice President 1', 'University Vice President 2', 'University Vice President 3', 'University Vice President 4', 'University Vice President 5')
ON CONFLICT DO NOTHING;

DELETE FROM "UserRole" ur
USING "Role" r
WHERE r."id" = ur."roleId"
  AND r."name" IN ('University Vice President 1', 'University Vice President 2', 'University Vice President 3', 'University Vice President 4', 'University Vice President 5');

-- Move account requests that referenced the numbered placeholder roles.
UPDATE "UserAccountRequest" ar
SET "roleId" = (SELECT "id" FROM "Role" WHERE "name" = 'University Vice President')
FROM "Role" r
WHERE r."id" = ar."roleId"
  AND r."name" IN ('University Vice President 1', 'University Vice President 2', 'University Vice President 3', 'University Vice President 4', 'University Vice President 5');

-- Remove the empty numbered placeholder roles.
DELETE FROM "Role"
WHERE "name" IN ('University Vice President 1', 'University Vice President 2', 'University Vice President 3', 'University Vice President 4', 'University Vice President 5');

-- Seed the five configurable University Vice President positions. Titles are
-- editable by the System Administrator and are not permanent values.
INSERT INTO "UniversityVicePresidentPosition" ("id", "positionNumber", "title", "description", "isActive", "createdAt", "updatedAt")
VALUES
  (md5(random()::text || clock_timestamp()::text), 1, 'Vice President for Academic Affairs', 'University Vice President position; the System Administrator configures the official title, description, and assigned account.', true, now(), now()),
  (md5(random()::text || clock_timestamp()::text), 2, 'Vice President for Research and Community Service', 'University Vice President position; the System Administrator configures the official title, description, and assigned account.', true, now(), now()),
  (md5(random()::text || clock_timestamp()::text), 3, 'Vice President for Administration and Development', 'University Vice President position; the System Administrator configures the official title, description, and assigned account.', true, now(), now()),
  (md5(random()::text || clock_timestamp()::text), 4, 'Vice President for Student Affairs', 'University Vice President position; the System Administrator configures the official title, description, and assigned account.', true, now(), now()),
  (md5(random()::text || clock_timestamp()::text), 5, 'Vice President for Finance and Business Development', 'University Vice President position; the System Administrator configures the official title, description, and assigned account.', true, now(), now())
ON CONFLICT ("positionNumber") DO NOTHING;
