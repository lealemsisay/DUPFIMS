-- University President is the sole authority for pending manually-created
-- account decisions. Correct role-permission grants only; no user, audit,
-- account-request, or decision history is removed or rewritten.

INSERT INTO "Permission" ("id", "key", "description")
VALUES (
  'users_approve_permission',
  'users:approve',
  'Approve, reject, or return account requests.'
)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p ON p."key" = 'users:approve'
WHERE r."name" = 'University President'
ON CONFLICT DO NOTHING;

DELETE FROM "RolePermission"
WHERE "roleId" IN (
    SELECT "id" FROM "Role" WHERE "name" = 'President''s Office Chairman'
  )
  AND "permissionId" IN (
    SELECT "id" FROM "Permission" WHERE "key" = 'users:approve'
  );
