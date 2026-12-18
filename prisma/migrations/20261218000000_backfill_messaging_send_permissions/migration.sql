-- Additive backfill for Phase 7 messaging permissions on existing databases.
-- Ensures existing seeded/migrated roles retain send/broadcast/approve capability
-- without deleting or altering custom records, while leaving President's Office Staff
-- read-only and System Administrator excluded from messaging.

INSERT INTO "Permission" ("id", "key", "description")
VALUES
  ('messages_send_permission', 'messages:send', 'Start conversations and send messages.'),
  ('messages_broadcast_permission', 'messages:broadcast', 'Message any active user across the university without approval.'),
  ('messages_broadcast_approval_permission', 'messages:broadcast:approval', 'Start university-wide group broadcasts that require Peace Forum President approval.'),
  ('messages_approve_permission', 'messages:approve', 'Approve, reject, or return pending broadcast messages.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p ON p."key" = 'messages:send'
WHERE r."name" IN (
  'Peace Forum President',
  'Peace Forum Vice President',
  'Secretary',
  'President''s Representative',
  'Peace Values Education',
  'Women Affairs',
  'Media and Communication',
  'Rapid Response and Early Warning',
  'Command Post',
  'Campus Police',
  'University President',
  'University Vice President',
  'President''s Office Chairman'
)
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p ON p."key" = 'messages:broadcast'
WHERE r."name" IN (
  'Peace Forum President',
  'University President',
  'University Vice President',
  'President''s Office Chairman'
)
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p ON p."key" = 'messages:broadcast:approval'
WHERE r."name" = 'Peace Forum Vice President'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p ON p."key" = 'messages:approve'
WHERE r."name" = 'Peace Forum President'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
