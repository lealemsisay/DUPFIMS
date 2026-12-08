import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser, roleIdByName } from "./helpers/fixtures";
import { getManagementOptions } from "../backend/users/user-service";
import { getRequestFormOptions } from "../backend/users/account-request-service";

before(async () => {
  await resetTestDatabase();
});

after(async () => {
  await prisma.$disconnect();
});

async function create(username: string, roleName: string) {
  return createFixtureUser({ fullName: username, username, roleName, password: "Temp1234" });
}

test("getManagementOptions exposes createAllowed according to actual permissions + targets", async () => {
  const admin = await create("matrix.admin", "System Administrator");
  const adminOptions = await getManagementOptions("System Administrator", admin.id);
  const adminTargets = adminOptions.roles.filter(({ createAllowed }) => createAllowed).map(({ name }) => name);
  assert.ok(adminTargets.includes("President's Office Chairman"));
  assert.ok(!adminTargets.includes("System Administrator"));

  const pf = await create("matrix.pf", "Peace Forum President");
  const pfOptions = await getManagementOptions("Peace Forum President", pf.id);
  const pfTargets = pfOptions.roles.filter(({ createAllowed }) => createAllowed).map(({ name }) => name);
  assert.ok(pfTargets.includes("Peace Values Education"));
  assert.ok(!pfTargets.includes("President's Office Staff"));
  assert.ok(!pfTargets.includes("System Administrator"));

  const secretary = await create("matrix.secretary", "Secretary");
  const secretaryOptions = await getRequestFormOptions(secretary.id);
  const secretaryTargets = secretaryOptions.roles.map(({ name }) => name);
  assert.deepEqual(secretaryTargets, ["Peace Forum Vice President"]);

  const poStaff = await create("matrix.postaff", "President's Office Staff");
  const poStaffOptions = await getRequestFormOptions(poStaff.id);
  const poTargets = poStaffOptions.roles.map(({ name }) => name);
  assert.deepEqual(poTargets, ["Peace Forum Vice President"]);

  const chairman = await create("matrix.chairman", "President's Office Chairman");
  const chairmanOptions = await getManagementOptions("System Administrator", chairman.id); // actual DB filters; caller role irrelevant
  const chairmanTargets = chairmanOptions.roles.filter(({ createAllowed }) => createAllowed).map(({ name }) => name);
  assert.ok(chairmanTargets.includes("Peace Values Education"));
  assert.ok(!chairmanTargets.includes("System Administrator"));
});

test("forged / inactive actors receive no create targets", async () => {
  const inactive = await create("matrix.inactive", "President's Office Staff");
  await prisma.user.update({ where: { id: inactive.id }, data: { status: "PENDING_AUTHORIZATION" } });
  const inactiveOptions = await getManagementOptions("System Administrator", inactive.id);
  assert.equal(inactiveOptions.roles.some(({ createAllowed }) => createAllowed), false);
  assert.ok(await roleIdByName("Peace Values Education"));
});
