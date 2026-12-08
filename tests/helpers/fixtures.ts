import { prisma } from "../../backend/prisma";
import { hashPassword } from "../../src/lib/password";
import { exclusiveRoleNames } from "../../backend/users/assignable-roles";

export type ProvisionableRoleName =
  | "Peace Forum President"
  | "University President"
  | "University Vice President"
  | "President's Office Staff"
  | "President's Office Chairman";

const exclusiveRoles = new Set<string>(exclusiveRoleNames);

export async function roleIdByName(name: string) {
  const role = await prisma.role.findUnique({
    where: { name },
    select: { id: true },
  });
  if (!role) {
    throw new Error(`Role "${name}" was not seeded.`);
  }
  return role.id;
}

export async function userIdByUsername(username: string) {
  const user = await prisma.user.findUnique({
    where: { username },
    select: { id: true },
  });
  if (!user) {
    throw new Error(`User "${username}" was not provisioned.`);
  }
  return user.id;
}

/**
 * Test fixture helper that inserts an active leadership user directly for
 * suites whose setup requires pre-existing active leadership accounts without
 * going through pending-authorization notifications. Provisioning workflow
 * tests call `createPendingProvisioning` / `approveProvisioning` directly.
 */
export async function provisionLeadershipUser(input: {
  fullName: string;
  username: string;
  email: string;
  roleName: ProvisionableRoleName;
  password?: string;
  positionId?: string | null;
  campusId?: string | null;
}) {
  const adminId = await userIdByUsername("systemadmin");
  const role = await prisma.role.findUniqueOrThrow({
    where: { name: input.roleName },
    select: { id: true, name: true },
  });
  const passwordHash = await hashPassword(input.password ?? "Temp1234");
  const user = await prisma.user.create({
    data: {
      username: input.username,
      email: input.email,
      fullName: input.fullName,
      passwordHash,
      status: "ACTIVE",
      mustChangePassword: true,
      roles: {
        create: {
          roleId: role.id,
          ...(exclusiveRoles.has(role.name) ? { exclusiveKey: role.id } : {}),
        },
      },
      ...(input.campusId
        ? { campuses: { create: { campusId: input.campusId, isPrimary: true } } }
        : {}),
    },
    select: { id: true },
  });
  if (input.positionId && input.roleName === "University Vice President") {
    await prisma.universityVicePresidentPosition.update({
      where: { id: input.positionId },
      data: { assignedUserId: user.id },
    });
  }
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "INITIAL_LEADERSHIP_ACCOUNT_PROVISIONED",
      entityType: "User",
      entityId: user.id,
      detail: {
        username: input.username,
        role: role.name,
        positionId: input.positionId ?? null,
        campusId: input.campusId ?? null,
      },
    },
  });
  return prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: {
      id: true,
      username: true,
      email: true,
      fullName: true,
      phoneNumber: true,
      status: true,
      mustChangePassword: true,
      createdAt: true,
      roles: { select: { role: { select: { id: true, name: true } } } },
      campuses: {
        select: { campus: { select: { id: true, name: true, code: true } } },
      },
      universityVicePresidentPosition: {
        select: { id: true, title: true, isActive: true },
      },
    },
  });
}

export async function createFixtureUser(input: {
  fullName: string;
  username: string;
  roleName: string;
  password: string;
}) {
  const role = await prisma.role.findUniqueOrThrow({
    where: { name: input.roleName },
    select: { id: true },
  });
  return prisma.user.create({
    data: {
      username: input.username,
      email: `${input.username}@test.local`,
      fullName: input.fullName,
      passwordHash: await hashPassword(input.password),
      status: "ACTIVE",
      mustChangePassword: false,
      roles: { create: { roleId: role.id } },
    },
    select: { id: true, username: true, fullName: true },
  });
}

export async function createCampusFixture() {
  return prisma.campus.create({
    data: { code: "TESTCAMPUS", name: "Test Campus" },
    select: { id: true },
  });
}

export async function actorRolesFor(username: string) {
  const user = await prisma.user.findUnique({
    where: { username },
    select: {
      roles: {
        select: {
          role: {
            select: {
              name: true,
              permissions: {
                select: { permission: { select: { key: true } } },
              },
            },
          },
        },
      },
    },
  });
  if (!user) {
    throw new Error(`User "${username}" was not provisioned.`);
  }
  return user.roles.map(({ role }) => ({
    name: role.name,
    permissions: role.permissions.map(({ permission }) => permission.key),
  }));
}
