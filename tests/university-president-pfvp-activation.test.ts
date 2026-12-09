import "./setup-env";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { prisma } from "../backend/prisma";
import {
  approveProvisioning,
  createPendingProvisioning,
} from "../backend/users/provisioning-service";
import { resetTestDatabase } from "./helpers/test-db";
import {
  createFixtureUser,
  provisionLeadershipUser,
  roleIdByName,
} from "./helpers/fixtures";

after(async () => prisma.$disconnect());

test("a Peace Forum Vice President pending account is activated only by University President with exactly its requested role and position", async () => {
  await resetTestDatabase();

  await provisionLeadershipUser({
    fullName: "PF President", username: "pfp.for.pfvp", email: "pfp.for.pfvp@test.local", roleName: "Peace Forum President",
  });
  const chairman = await createFixtureUser({ fullName: "Office Chairman", username: "chair.pfvp", roleName: "President's Office Chairman", password: "Temp1234" });
  const universityPresident = await createFixtureUser({ fullName: "University President", username: "up.pfvp", roleName: "University President", password: "Temp1234" });
  const pending = await createPendingProvisioning(chairman.id, {
    fullName: "Requested PFVP",
    username: "requested.pfvp",
    email: "requested.pfvp@test.local",
    phoneNumber: null,
    password: "Temp1234",
    roleId: await roleIdByName("Peace Forum Vice President"),
    campusId: null,
    positionId: null,
  });
  const requestedUserId = pending.id;

  await assert.rejects(
    () => approveProvisioning(pending.requestId, chairman.id, "Chairman attempted activation."),
    /Only the University President can decide account requests./,
  );
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: requestedUserId }, select: { status: true } })).status, "PENDING_AUTHORIZATION");

  await approveProvisioning(pending.requestId, universityPresident.id, "University President verified PFVP appointment.");
  const approvedUser = await prisma.user.findUniqueOrThrow({
    where: { id: requestedUserId },
    select: { status: true, roles: { select: { role: { select: { name: true } } } } },
  });
  assert.equal(approvedUser.status, "ACTIVE");
  assert.deepEqual(approvedUser.roles.map(({ role }) => role.name), ["Peace Forum Vice President"]);
});

