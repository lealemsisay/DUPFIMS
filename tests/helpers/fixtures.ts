import { prisma } from "../../backend/prisma";
import { hashPassword } from "../../src/lib/password";
import { provisionLeadershipAccount } from "../../backend/users/provisioning-service";

export type ProvisionableRoleName =
  | "Peace Forum President"
  | "University President"
  | "University Vice President"
  | "President's Office Staff"
  | "President's Office Chairman";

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

export function provisionLeadershipUser(input: {
  fullName: string;
  username: string;
  email: string;
  roleName: ProvisionableRoleName;
  password?: string;
  positionId?: string | null;
  campusId?: string | null;
}) {
  return (async () => {
    const adminId = await userIdByUsername("systemadmin");
    return provisionLeadershipAccount(adminId, {
      fullName: input.fullName,
      username: input.username,
      email: input.email,
      phoneNumber: null,
      roleId: await roleIdByName(input.roleName),
      campusId: input.campusId ?? null,
      positionId: input.positionId ?? null,
      password: input.password ?? "Temp1234",
    });
  })();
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
    select: { id: true, username: true },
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
