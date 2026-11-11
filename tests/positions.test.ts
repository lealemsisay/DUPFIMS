import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../backend/prisma";
import {
  getPositionHistory,
  listPositions,
  updatePosition,
} from "../backend/users/provisioning-service";
import { resetTestDatabase } from "./helpers/test-db";
import {
  provisionLeadershipUser,
  userIdByUsername,
} from "./helpers/fixtures";

let adminId: string;

before(async () => {
  await resetTestDatabase();
  adminId = await userIdByUsername("systemadmin");
  await provisionLeadershipUser({
    fullName: "Peace Forum President",
    username: "pfpresident",
    email: "pfpresident@test.local",
    roleName: "Peace Forum President",
  });
  await provisionLeadershipUser({
    fullName: "Research Vice President",
    username: "researchvp",
    email: "researchvp@test.local",
    roleName: "University Vice President",
    positionId: (await listPositions())[1].id,
  });
});

after(async () => {
  await prisma.$disconnect();
});

test("editing a position title keeps its stable record, assignment, roles, permissions, and history", async () => {
  const before = (await listPositions())[1];
  assert.equal(before.assignedUser?.username, "researchvp");

  const permissionCountBefore = await prisma.rolePermission.count();
  const roleCountBefore = await prisma.role.count();
  const notificationCountBefore = await prisma.notification.count();
  const historyBefore = await getPositionHistory(before.id);

  const updated = await updatePosition(adminId, before.id, {
    title: "Vice President for Research and Technology Transfer",
  });
  assert.equal(updated.title, "Vice President for Research and Technology Transfer");
  assert.equal(updated.id, before.id, "the position record must keep its stable ID");
  assert.equal(updated.assignedUser?.id, before.assignedUser?.id);
  assert.equal(updated.assignedUser?.username, "researchvp");

  const positionsAfter = await prisma.universityVicePresidentPosition.findMany();
  assert.equal(positionsAfter.length, 5, "no position may be added or removed");
  assert.deepEqual(
    positionsAfter.map(({ positionNumber }) => positionNumber).sort(),
    [1, 2, 3, 4, 5],
  );

  const assignedUser = await prisma.user.findUniqueOrThrow({
    where: { username: "researchvp" },
    select: {
      status: true,
      roles: { select: { role: { select: { name: true } } } },
    },
  });
  assert.equal(assignedUser.status, "ACTIVE");
  assert.ok(
    assignedUser.roles.some(({ role }) => role.name === "University Vice President"),
    "the University Vice President role must be unaffected",
  );

  assert.equal(await prisma.rolePermission.count(), permissionCountBefore);
  assert.equal(await prisma.role.count(), roleCountBefore);
  assert.equal(
    await prisma.notification.count(),
    notificationCountBefore,
    "editing a position title must not send notifications",
  );

  const historyAfter = await getPositionHistory(before.id);
  assert.equal(historyAfter.length, historyBefore.length + 1);
  const latest = historyAfter[0];
  assert.equal(latest.action, "POSITION_TITLE_CHANGED");
  assert.equal(latest.actor?.username, "systemadmin");
  assert.equal(
    (latest.detail as { previousTitle?: string; newTitle?: string })?.previousTitle,
    before.title,
  );
  assert.equal(
    (latest.detail as { previousTitle?: string; newTitle?: string })?.newTitle,
    "Vice President for Research and Technology Transfer",
  );

  const titleChanges = await prisma.auditLog.count({
    where: {
      entityType: "UniversityVicePresidentPosition",
      action: "POSITION_TITLE_CHANGED",
    },
  });
  assert.equal(titleChanges, 1, "a single edit must be audited exactly once");
});
