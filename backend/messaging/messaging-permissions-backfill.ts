import { isMockDatabaseActive, prisma } from "../prisma";

const MESSAGING_PERMISSIONS = [
  ["messages:send", "Start conversations and send messages."],
  [
    "messages:broadcast",
    "Message any active user across the university without approval.",
  ],
  [
    "messages:broadcast:approval",
    "Start university-wide group broadcasts that require Peace Forum President approval.",
  ],
  ["messages:approve", "Approve, reject, or return pending broadcast messages."],
] as const;

const SENDER_ROLE_NAMES = [
  "Peace Forum President",
  "Peace Forum Vice President",
  "Secretary",
  "President's Representative",
  "Peace Values Education",
  "Women Affairs",
  "Media and Communication",
  "Rapid Response and Early Warning",
  "Command Post",
  "Campus Police",
  "University President",
  "University Vice President",
  "President's Office Chairman",
] as const;

const BROADCAST_ROLE_NAMES = [
  "Peace Forum President",
  "University President",
  "University Vice President",
  "President's Office Chairman",
] as const;

/**
 * Ensures Phase 7 messaging permissions exist on upgraded PostgreSQL databases
 * where schema migrations ran without re-running `prisma/seed.ts`.
 * Leaves `President's Office Staff` (read-only) and `System Administrator` untouched,
 * and respects roles that had messaging permissions explicitly modified via Role Management.
 */
export async function ensureMessagingPermissionsBackfilled() {
  if (process.env.NODE_ENV === "test" || isMockDatabaseActive()) return;

  const existingSend = await prisma.permission.findUnique({
    where: { key: "messages:send" },
    select: { id: true },
  });

  const senderRoles = await prisma.role.findMany({
    where: {
      name: { in: [...SENDER_ROLE_NAMES] },
    },
    select: {
      id: true,
      name: true,
      permissions: { select: { permission: { select: { key: true } } } },
    },
  });

  const rolesNeedingSend = senderRoles.filter((role) => {
    const keys = new Set(role.permissions.map(({ permission }) => permission.key));
    return !keys.has("messages:send");
  });

  if (existingSend && rolesNeedingSend.length === 0) {
    return;
  }

  // Respect explicit Role Management edits if an admin modified any of those roles after messages:send existed.
  if (existingSend && rolesNeedingSend.length > 0) {
    const manualRoleChange = await prisma.auditLog.findFirst({
      where: {
        action: "ROLE_PERMISSIONS_CHANGED",
        entityType: "Role",
        entityId: { in: rolesNeedingSend.map((role) => role.id) },
      },
      select: { id: true },
    });
    if (manualRoleChange) return;
  }

  const permIds = new Map<string, string>();
  for (const [key, description] of MESSAGING_PERMISSIONS) {
    const record = await prisma.permission.upsert({
      where: { key },
      update: {},
      create: { key, description },
      select: { id: true },
    });
    permIds.set(key, record.id);
  }

  const allRoles = await prisma.role.findMany({
    where: {
      name: { in: [...SENDER_ROLE_NAMES] },
    },
    select: { id: true, name: true },
  });
  const roleByName = new Map(allRoles.map((role) => [role.name, role.id]));

  const links: Array<{ roleId: string; permissionId: string }> = [];
  const sendId = permIds.get("messages:send");
  if (sendId) {
    for (const roleName of SENDER_ROLE_NAMES) {
      const roleId = roleByName.get(roleName);
      if (roleId) links.push({ roleId, permissionId: sendId });
    }
  }

  const broadcastId = permIds.get("messages:broadcast");
  if (broadcastId) {
    for (const roleName of BROADCAST_ROLE_NAMES) {
      const roleId = roleByName.get(roleName);
      if (roleId) links.push({ roleId, permissionId: broadcastId });
    }
  }

  const approvalId = permIds.get("messages:broadcast:approval");
  const pfvpId = roleByName.get("Peace Forum Vice President");
  if (approvalId && pfvpId) {
    links.push({ roleId: pfvpId, permissionId: approvalId });
  }

  const approveId = permIds.get("messages:approve");
  const pfpId = roleByName.get("Peace Forum President");
  if (approveId && pfpId) {
    links.push({ roleId: pfpId, permissionId: approveId });
  }

  if (links.length > 0) {
    await prisma.rolePermission.createMany({
      data: links,
      skipDuplicates: true,
    });
  }
}
