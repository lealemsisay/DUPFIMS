import "./setup-env";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { after, before, test } from "node:test";
import { prisma } from "../backend/prisma";
import { hashPassword, verifyPassword } from "../src/lib/password";
import {
  ProvisioningError,
  assignPosition,
  listPositions,
  provisionLeadershipAccount,
  reassignPosition,
  setPositionStatus,
  transferPeaceForumPresidency,
  updatePosition,
} from "../backend/users/provisioning-service";
import { resetTestDatabase } from "./helpers/test-db";
import {
  createCampusFixture,
  provisionLeadershipUser,
  roleIdByName,
  userIdByUsername,
} from "./helpers/fixtures";

let testCampusId: string;

before(async () => {
  await resetTestDatabase();
});

after(async () => {
  await prisma.$disconnect();
});

test("a University Vice President account cannot be provisioned before the Peace Forum President exists", async () => {
  const positions = await prisma.universityVicePresidentPosition.findMany({
    orderBy: { positionNumber: "asc" },
  });
  await assert.rejects(
    () =>
      provisionLeadershipUser({
        fullName: "Early Vice President",
        username: "earlyvp",
        email: "earlyvp@test.local",
        roleName: "University Vice President",
        positionId: positions[0].id,
      }),
    (error: unknown) =>
      error instanceof ProvisioningError && error.status === 409,
  );
});

test("the System Administrator creates the Peace Forum President account", async () => {
  const president = await provisionLeadershipUser({
    fullName: "Peace Forum President",
    username: "pfpresident",
    email: "pfpresident@test.local",
    roleName: "Peace Forum President",
  });
  assert.equal(president.status, "ACTIVE");
  assert.equal(president.username, "pfpresident");
  assert.ok(president.mustChangePassword);
  assert.deepEqual(president.campuses, [], "the Peace Forum President serves all campuses");

  const stored = await prisma.user.findUniqueOrThrow({
    where: { id: president.id },
    select: { passwordHash: true },
  });
  assert.match(stored.passwordHash, /^\$2[aby]\$/);
  assert.equal(await verifyPassword("Temp1234", stored.passwordHash), true);

  const audit = await prisma.auditLog.findFirst({
    where: {
      entityType: "User",
      entityId: president.id,
      action: "INITIAL_LEADERSHIP_ACCOUNT_PROVISIONED",
    },
    select: { actorId: true },
  });
  assert.ok(audit, "provisioning must be recorded in the audit log");
  assert.equal(audit?.actorId, await userIdByUsername("systemadmin"));
});

test("exactly five University Vice President positions exist with stable IDs and unique internal numbers", async () => {
  const positions = await prisma.universityVicePresidentPosition.findMany({
    orderBy: { positionNumber: "asc" },
  });
  assert.equal(positions.length, 5);
  assert.deepEqual(
    positions.map((position) => position.positionNumber),
    [1, 2, 3, 4, 5],
  );
  assert.ok(positions.every((position) => position.isActive));
  assert.equal(new Set(positions.map((position) => position.id)).size, 5);
  assert.ok(
    positions.every((position) => !/^Vice President [1-5]$/.test(position.title)),
    "generic position titles must not be used",
  );
});

test("the System Administrator edits all five official position titles without duplicating positions", async () => {
  const adminId = await userIdByUsername("systemadmin");
  const positions = await listPositions();
  const newTitles = [
    "Vice President for Academic Programmes",
    "Vice President for Research and Community Engagement",
    "Vice President for Administration and Campus Development",
    "Vice President for Student Affairs and Services",
    "Vice President for Finance and Business Investment",
  ];
  for (const [index, position] of positions.entries()) {
    const updated = await updatePosition(adminId, position.id, {
      title: newTitles[index],
    });
    assert.equal(updated.title, newTitles[index]);
    assert.equal(updated.id, position.id);
  }

  const rows = await prisma.universityVicePresidentPosition.findMany();
  assert.equal(rows.length, 5, "editing titles must not create positions");
  const titleChanges = await prisma.auditLog.count({
    where: {
      entityType: "UniversityVicePresidentPosition",
      action: "POSITION_TITLE_CHANGED",
    },
  });
  assert.equal(titleChanges, 5, "every title change must be audited");
});

test("the System Administrator creates five University Vice President accounts, each on a different position", async () => {
  const positions = await listPositions();
  for (const [index, position] of positions.entries()) {
    const vicePresident = await provisionLeadershipUser({
      fullName: `University Vice President ${index + 1}`,
      username: `vp${index + 1}`,
      email: `vp${index + 1}@test.local`,
      roleName: "University Vice President",
      positionId: position.id,
    });
    assert.equal(vicePresident.status, "ACTIVE");
    assert.equal(vicePresident.universityVicePresidentPosition?.id, position.id);
    assert.deepEqual(
      vicePresident.campuses,
      [],
      "every University Vice President serves all campuses",
    );
  }

  const assigned = await prisma.universityVicePresidentPosition.findMany({
    where: { assignedUserId: { not: null } },
  });
  assert.equal(assigned.length, 5);
  assert.equal(
    new Set(assigned.map((position) => position.assignedUserId)).size,
    5,
    "each account must hold a different position",
  );

  const vicePresidentRole = await prisma.role.findUnique({
    where: { name: "University Vice President" },
    select: { id: true },
  });
  const assignments = await prisma.userRole.count({
    where: { roleId: vicePresidentRole!.id },
  });
  assert.equal(
    assignments,
    5,
    "all five accounts share the single University Vice President role",
  );
});

test("the same position cannot be assigned to two University Vice President accounts", async () => {
  const adminId = await userIdByUsername("systemadmin");
  const positions = await listPositions();
  const takenPosition = positions.find((position) => position.assignedUser)!;
  const otherPosition = positions.find(
    (position) => position.id !== takenPosition.id,
  )!;

  await assert.rejects(
    () =>
      provisionLeadershipUser({
        fullName: "Sixth Vice President",
        username: "vp6",
        email: "vp6@test.local",
        roleName: "University Vice President",
        positionId: takenPosition.id,
      }),
    (error: unknown) =>
      error instanceof ProvisioningError && error.status === 409,
    "provisioning must reject an already assigned position",
  );

  await assert.rejects(
    () =>
      assignPosition(adminId, otherPosition.id, {
        userId: takenPosition.assignedUser!.id,
      }),
    (error: unknown) =>
      error instanceof ProvisioningError && error.status === 409,
    "position assignment must reject a position held by another account",
  );

  const duplicates = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*) AS count FROM "UniversityVicePresidentPosition"
    WHERE "isActive" = true AND "assignedUserId" IS NOT NULL`;
  assert.equal(
    Number(duplicates[0].count),
    5,
    "no more than five active positions carry an assignment",
  );
});

test("the System Administrator creates University President and President's Office Staff accounts", async () => {
  const universityPresident = await provisionLeadershipUser({
    fullName: "University President",
    username: "upresident",
    email: "upresident@test.local",
    roleName: "University President",
  });
  assert.equal(universityPresident.status, "ACTIVE");

  const officeStaff = await provisionLeadershipUser({
    fullName: "President's Office Staff",
    username: "officestaff",
    email: "officestaff@test.local",
    roleName: "President's Office Staff",
  });
  assert.equal(officeStaff.status, "ACTIVE");

  const positions = await listPositions();
  const provisionInput = {
    fullName: "Invalid Staff",
    username: "invalidstaff",
    email: "invalidstaff@test.local",
    phoneNumber: null,
    roleId: await roleIdByName("President's Office Staff"),
    campusId: null,
    positionId: positions[0].id,
    password: "Temp1234",
  };
  const adminId = await userIdByUsername("systemadmin");
  await assert.rejects(
    () => provisionLeadershipAccount(adminId, provisionInput),
    (error: unknown) =>
      error instanceof ProvisioningError && error.status === 400,
    "a position cannot be selected for a non Vice President role",
  );
});

test("a deactivated position cannot be assigned until it is reactivated", async () => {
  const adminId = await userIdByUsername("systemadmin");
  const positions = await listPositions();
  const target = positions[3];
  // Free the position by removing its current holder (test database only).
  await prisma.user.delete({ where: { id: target.assignedUser!.id } });
  const freed = (await listPositions()).find(
    (position) => position.id === target.id,
  )!;
  assert.equal(freed.assignedUser, null);

  const unassignedVicePresident = await prisma.user.create({
    data: {
      username: "unassignedvp",
      email: "unassignedvp@test.local",
      fullName: "Unassigned Vice President",
      passwordHash: await hashPassword("Temp1234"),
      status: "ACTIVE",
      mustChangePassword: false,
      roles: {
        create: { roleId: await roleIdByName("University Vice President") },
      },
    },
    select: { id: true },
  });

  const deactivated = await setPositionStatus(adminId, target.id, {
    isActive: false,
  });
  assert.equal(deactivated.isActive, false);
  await assert.rejects(
    () =>
      assignPosition(adminId, target.id, {
        userId: unassignedVicePresident.id,
      }),
    (error: unknown) =>
      error instanceof ProvisioningError && error.status === 409,
    "deactivated positions cannot be assigned",
  );

  const reactivated = await setPositionStatus(adminId, target.id, {
    isActive: true,
  });
  assert.equal(reactivated.isActive, true);
  const assigned = await assignPosition(adminId, target.id, {
    userId: unassignedVicePresident.id,
  });
  assert.equal(assigned.assignedUser?.id, unassignedVicePresident.id);

  const history = await prisma.auditLog.findMany({
    where: {
      entityType: "UniversityVicePresidentPosition",
      entityId: target.id,
    },
    select: { action: true },
  });
  assert.ok(history.some(({ action }) => action === "POSITION_DEACTIVATED"));
  assert.ok(history.some(({ action }) => action === "POSITION_ACTIVATED"));
  assert.ok(history.some(({ action }) => action === "POSITION_ASSIGNED"));
});

test("university-wide roles cannot be assigned a campus", async () => {
  testCampusId = (await createCampusFixture()).id;
  const positions = await listPositions();
  const cases = [
    {
      username: "campuspresident",
      roleName: "University President" as const,
      positionId: null,
    },
    {
      username: "campuschairman",
      roleName: "President's Office Chairman" as const,
      positionId: null,
    },
    {
      username: "campusvp",
      roleName: "University Vice President" as const,
      positionId: positions[0].id,
    },
  ];

  for (const item of cases) {
    await assert.rejects(
      () =>
        provisionLeadershipUser({
          fullName: item.username,
          username: item.username,
          email: `${item.username}@test.local`,
          roleName: item.roleName,
          positionId: item.positionId,
          campusId: testCampusId,
        }),
      (error: unknown) => error instanceof ProvisioningError && error.status === 400,
      `${item.roleName} must serve all campuses`,
    );
  }

  assert.equal(
    await prisma.user.count({
      where: { username: { in: cases.map(({ username }) => username) } },
    }),
    0,
    "rejected provisioning must not create accounts",
  );
});

test("exactly one President's Office Chairman can be provisioned", async () => {
  const chairman = await provisionLeadershipUser({
    fullName: "President's Office Chairman",
    username: "chairman",
    email: "chairman@test.local",
    roleName: "President's Office Chairman",
  });
  assert.equal(chairman.status, "ACTIVE");
  assert.deepEqual(chairman.campuses, []);
  assert.equal(chairman.roles[0]?.role.name, "President's Office Chairman");

  await assert.rejects(
    () =>
      provisionLeadershipUser({
        fullName: "Second Chairman",
        username: "chairman2",
        email: "chairman2@test.local",
        roleName: "President's Office Chairman",
      }),
    (error: unknown) => error instanceof ProvisioningError && error.status === 409,
  );

  const chairmanRoleId = await roleIdByName("President's Office Chairman");
  assert.equal(
    await prisma.userRole.count({ where: { roleId: chairmanRoleId } }),
    1,
  );
});

test("a second Peace Forum President cannot be provisioned", async () => {
  await assert.rejects(
    () =>
      provisionLeadershipUser({
        fullName: "Second President",
        username: "president2",
        email: "president2@test.local",
        roleName: "Peace Forum President",
      }),
    (error: unknown) => error instanceof ProvisioningError && error.status === 409,
  );
});

test("the database rejects a second exclusive-role assignment", async () => {
  const presidentRoleId = await roleIdByName("Peace Forum President");
  const extraUser = await prisma.user.create({
    data: {
      username: "directpresident",
      email: "directpresident@test.local",
      fullName: "Direct President",
      passwordHash: await hashPassword("Temp1234"),
      status: "ACTIVE",
    },
    select: { id: true },
  });
  await assert.rejects(
    () =>
      prisma.userRole.create({
        data: { userId: extraUser.id, roleId: presidentRoleId },
      }),
    (error: unknown) =>
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002",
  );
});

test("the database rejects a campus assignment for a university-wide account", async () => {
  const vicePresident = await prisma.user.findUniqueOrThrow({
    where: { username: "vp1" },
    select: { id: true },
  });
  await assert.rejects(
    () =>
      prisma.userCampus.create({
        data: { userId: vicePresident.id, campusId: testCampusId },
      }),
  );
});

test("the database keeps exactly five vice president positions", async () => {
  await assert.rejects(() =>
    prisma.universityVicePresidentPosition.create({
      data: { positionNumber: 6, title: "Extra Vice President Position" },
    }),
  );
  await assert.rejects(() =>
    prisma.universityVicePresidentPosition.delete({
      where: { positionNumber: 1 },
    }),
  );
  assert.equal(await prisma.universityVicePresidentPosition.count(), 5);
});

test("reassigning a vice president preserves position history", async () => {
  const positions = await listPositions();
  const from = positions[0];
  const to = positions[1];
  const movedUser = from.assignedUser;
  assert.ok(movedUser, "the source position must have an assigned vice president");

  await prisma.universityVicePresidentPosition.update({
    where: { id: to.id },
    data: { assignedUserId: null },
  });

  const result = await reassignPosition(
    await userIdByUsername("systemadmin"),
    from.id,
    { toPositionId: to.id },
  );
  assert.equal(result.from.assignedUser, null);
  assert.equal(result.to.assignedUser?.id, movedUser.id);

  const audits = await prisma.auditLog.findMany({
    where: {
      action: "POSITION_REASSIGNED",
      entityId: { in: [from.id, to.id] },
    },
    select: { entityId: true },
  });
  assert.ok(audits.some(({ entityId }) => entityId === from.id));
  assert.ok(audits.some(({ entityId }) => entityId === to.id));
});

test("Peace Forum President succession transfers the role and preserves history", async () => {
  const predecessorId = await userIdByUsername("pfpresident");
  const successorId = await userIdByUsername("vp1");
  const roleId = await roleIdByName("Peace Forum President");

  const result = await transferPeaceForumPresidency(
    await userIdByUsername("systemadmin"),
    { successorUserId: successorId, reason: "Documented in-app succession test" },
  );

  assert.equal(result.predecessor.id, predecessorId);
  assert.equal(result.successor.id, successorId);
  assert.equal(
    await prisma.userRole.count({ where: { roleId } }),
    1,
    "the presidency role must remain exclusive",
  );
  assert.ok(
    await prisma.userRole.findUnique({
      where: { userId_roleId: { userId: successorId, roleId } },
      select: { userId: true },
    }),
  );
  assert.equal(
    (await prisma.user.findUniqueOrThrow({
      where: { id: predecessorId },
      select: { status: true },
    })).status,
    "INACTIVE",
  );
  assert.equal(
    await prisma.userSession.count({ where: { userId: predecessorId } }),
    0,
  );
  assert.equal(
    await prisma.auditLog.count({
      where: {
        action: "PEACE_FORUM_PRESIDENT_SUCCESSION",
        entityId: { in: [predecessorId, successorId] },
      },
    }),
    2,
  );
});
