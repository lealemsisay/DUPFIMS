import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../backend/prisma";
import {
  AccountRequestServiceError,
  decideRequest,
  getAccountRequestActor,
  resubmitAccountRequest,
  submitAccountRequest,
} from "../backend/users/account-request-service";
import { AccountRequestRepositoryError } from "../backend/users/account-request-repository";
import { resetTestDatabase } from "./helpers/test-db";
import {
  actorRolesFor,
  createCampusFixture,
  createFixtureUser,
  provisionLeadershipUser,
  roleIdByName,
} from "./helpers/fixtures";

let presidentId: string;
let vicePresidentId: string;
let secretaryId: string;
let campusId: string;

function requestInput(overrides: {
  username: string;
  email: string;
  fullName?: string;
  roleName: string;
  campusId?: string | null;
  organizationalUnitId?: string | null;
  password?: string;
}) {
  return {
    fullName: overrides.fullName ?? "Requested User",
    username: overrides.username,
    email: overrides.email,
    phoneNumber: null,
    password: overrides.password ?? "Secret99",
    roleId: "",
    campusId: overrides.campusId ?? null,
    organizationalUnitId: overrides.organizationalUnitId ?? null,
    mustChangePassword: true as const,
  };
}

async function submitAs(
  requesterId: string,
  requesterRole: "Peace Forum President" | "Peace Forum Vice President" | "Secretary",
  input: ReturnType<typeof requestInput>,
  roleName: string,
) {
  return submitAccountRequest(requesterId, requesterRole, {
    ...input,
    roleId: await roleIdByName(roleName),
  });
}

before(async () => {
  await resetTestDatabase();
  presidentId = (
    await provisionLeadershipUser({
      fullName: "Peace Forum President",
      username: "pfpresident",
      email: "pfpresident@test.local",
      roleName: "Peace Forum President",
    })
  ).id;
  vicePresidentId = (
    await createFixtureUser({
      fullName: "Peace Forum Vice President",
      username: "pfvp",
      roleName: "Peace Forum Vice President",
      password: "Temp1234",
    })
  ).id;
  secretaryId = (
    await createFixtureUser({
      fullName: "Peace Forum Secretary",
      username: "pfsec",
      roleName: "Secretary",
      password: "Temp1234",
    })
  ).id;
  campusId = (await createCampusFixture()).id;
});

after(async () => {
  await prisma.$disconnect();
});

test("the Peace Forum Vice President submits an account request", async () => {
  const request = await submitAs(
    vicePresidentId,
    "Peace Forum Vice President",
    requestInput({
      username: "requestedrep",
      email: "requestedrep@test.local",
      roleName: "President's Representative",
    }),
    "President's Representative",
  );
  assert.equal(request.status, "PENDING_APPROVAL");
  assert.equal(request.decisions.at(-1)?.action, "SUBMITTED");
  assert.equal(request.role.name, "President's Representative");
});

test("the Secretary submits an account request for an organizational unit role", async () => {
  const unit = await prisma.organizationalUnit.findUniqueOrThrow({
    where: { name: "Campus Police" },
    select: { id: true },
  });
  const request = await submitAs(
    secretaryId,
    "Secretary",
    requestInput({
      username: "requestedpolice",
      email: "requestedpolice@test.local",
      roleName: "Campus Police",
      campusId,
      organizationalUnitId: unit.id,
    }),
    "Campus Police",
  );
  assert.equal(request.status, "PENDING_APPROVAL");
  assert.equal(request.campus?.code, "TESTCAMPUS");
  assert.equal(request.organizationalUnit?.name, "Campus Police");
});

test("the Peace Forum President receives a notification for each submitted request", async () => {
  const notifications = await prisma.notification.findMany({
    where: {
      recipientId: presidentId,
      title: "Account request awaiting approval",
    },
  });
  assert.equal(notifications.length, 2);
});

test("the Peace Forum President approves an account request and the account becomes active", async () => {
  const pending = await prisma.userAccountRequest.findFirstOrThrow({
    where: { username: "requestedrep" },
    select: { id: true },
  });
  const decided = await decideRequest(pending.id, presidentId, true, {
    decision: "APPROVED",
    reason: "Confirmed for campus liaison duties.",
  });
  assert.equal(decided.status, "APPROVED");
  assert.equal(decided.approvedUser?.status, "ACTIVE");
  assert.equal(decided.decisionReason, "Confirmed for campus liaison duties.");

  const user = await prisma.user.findUnique({
    where: { username: "requestedrep" },
    select: { status: true, roles: { select: { role: { select: { name: true } } } } },
  });
  assert.ok(user, "the approved request must create the account");
  assert.equal(user.status, "ACTIVE");
  assert.ok(
    user.roles.some(({ role }) => role.name === "President's Representative"),
  );

  const decisions = await prisma.accountRequestDecision.findMany({
    where: { requestId: pending.id },
    orderBy: { createdAt: "asc" },
    select: { action: true },
  });
  assert.deepEqual(
    decisions.map(({ action }) => action),
    ["SUBMITTED", "APPROVED"],
  );

  const audit = await prisma.auditLog.findFirst({
    where: {
      entityType: "UserAccountRequest",
      entityId: pending.id,
      action: "ACCOUNT_REQUEST_APPROVED",
    },
    select: { actorId: true },
  });
  assert.ok(audit);
  assert.equal(audit?.actorId, presidentId);

  const requesterNotified = await prisma.notification.findFirst({
    where: { recipientId: vicePresidentId, title: "Account request approved" },
  });
  assert.ok(requesterNotified, "the requester must be notified of the decision");
});

test("the Peace Forum President rejects another account request and no account is created", async () => {
  const pending = await prisma.userAccountRequest.findFirstOrThrow({
    where: { username: "requestedpolice" },
    select: { id: true },
  });
  const decided = await decideRequest(pending.id, presidentId, true, {
    decision: "REJECTED",
    reason: "Campus police staffing is currently sufficient.",
  });
  assert.equal(decided.status, "REJECTED");
  assert.equal(
    await prisma.user.count({ where: { username: "requestedpolice" } }),
    0,
    "rejected requests must not create accounts",
  );
  const requesterNotified = await prisma.notification.findFirst({
    where: { recipientId: secretaryId, title: "Account request rejected" },
  });
  assert.ok(requesterNotified);
});

test("the Peace Forum Vice President cannot approve account requests", async () => {
  const actor = getAccountRequestActor(await actorRolesFor("pfvp"));
  assert.equal(actor.canApprove, false);
  await assert.rejects(
    () =>
      decideRequest("any-request-id", vicePresidentId, actor.canApprove, {
        decision: "APPROVED",
        reason: "Attempted approval",
      }),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );
});

test("the Secretary cannot approve account requests", async () => {
  const actor = getAccountRequestActor(await actorRolesFor("pfsec"));
  assert.equal(actor.canApprove, false);
  await assert.rejects(
    () =>
      decideRequest("any-request-id", secretaryId, actor.canApprove, {
        decision: "APPROVED",
        reason: "Attempted approval",
      }),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );
});

test("the System Administrator, University leadership, and office staff cannot approve ordinary account requests", async () => {
  await provisionLeadershipUser({
    fullName: "University President",
    username: "upresident",
    email: "upresident@test.local",
    roleName: "University President",
  });
  await provisionLeadershipUser({
    fullName: "University Vice President",
    username: "universityvp",
    email: "universityvp@test.local",
    roleName: "University Vice President",
    positionId: (await prisma.universityVicePresidentPosition.findFirstOrThrow({
      where: { positionNumber: 1 },
      select: { id: true },
    })).id,
  });
  await provisionLeadershipUser({
    fullName: "President's Office Staff",
    username: "officestaff",
    email: "officestaff@test.local",
    roleName: "President's Office Staff",
  });

  for (const username of [
    "systemadmin",
    "upresident",
    "universityvp",
    "officestaff",
  ]) {
    const roles = await actorRolesFor(username);
    assert.throws(
      () => getAccountRequestActor(roles),
      (error: unknown) =>
        error instanceof AccountRequestServiceError && error.status === 403,
      `${username} must not be able to view or decide account requests`,
    );
  }
});

test("the Peace Forum President cannot approve their own account request", async () => {
  const own = await submitAs(
    presidentId,
    "Peace Forum President",
    requestInput({
      username: "presidentown",
      email: "presidentown@test.local",
      roleName: "President's Representative",
    }),
    "President's Representative",
  );
  await assert.rejects(
    () =>
      decideRequest(own.id, presidentId, true, {
        decision: "APPROVED",
        reason: "Self approval attempt",
      }),
    (error: unknown) =>
      error instanceof AccountRequestRepositoryError && error.status === 403,
  );
  const still = await prisma.userAccountRequest.findUniqueOrThrow({
    where: { id: own.id },
    select: { status: true },
  });
  assert.equal(
    still.status,
    "PENDING_APPROVAL",
    "the own request must remain pending",
  );
});

test("a returned request can be corrected and resubmitted", async () => {
  const request = await submitAs(
    secretaryId,
    "Secretary",
    requestInput({
      username: "returneduser",
      email: "returneduser@test.local",
      roleName: "President's Representative",
    }),
    "President's Representative",
  );
  const returned = await decideRequest(request.id, presidentId, true, {
    decision: "RETURNED_FOR_CORRECTION",
    reason: "Use the correct full name.",
  });
  assert.equal(returned.status, "RETURNED_FOR_CORRECTION");

  const resubmitted = await resubmitAccountRequest(
    request.id,
    secretaryId,
    "Secretary",
    {
      ...(await requestInput({
        username: "returneduser",
        email: "returneduser@test.local",
        fullName: "Returned User Corrected",
        roleName: "President's Representative",
      })),
      roleId: await roleIdByName("President's Representative"),
    },
  );
  assert.equal(resubmitted.status, "PENDING_APPROVAL");
  assert.equal(resubmitted.fullName, "Returned User Corrected");
  const decisions = await prisma.accountRequestDecision.findMany({
    where: { requestId: request.id },
    orderBy: { createdAt: "asc" },
    select: { action: true },
  });
  assert.deepEqual(
    decisions.map(({ action }) => action),
    ["SUBMITTED", "RETURNED_FOR_CORRECTION", "RESUBMITTED"],
  );
});
