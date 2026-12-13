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
import {
  enqueueNotification,
  processNotificationOutbox,
} from "../backend/notifications/notification-repository";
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
let officeStaffId: string;
let campusId: string;
let chairmanId: string;
let universityPresidentId: string;
const universityVicePresidentIds: string[] = [];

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
  requesterRole: "Peace Forum President" | "System Administrator",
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
  chairmanId = (
    await provisionLeadershipUser({
      fullName: "President's Office Chairman",
      username: "chairman",
      email: "chairman@test.local",
      roleName: "President's Office Chairman",
    })
  ).id;
  universityPresidentId = (
    await provisionLeadershipUser({
      fullName: "University President",
      username: "upresident",
      email: "upresident@test.local",
      roleName: "University President",
    })
  ).id;
  for (let positionNumber = 1; positionNumber <= 5; positionNumber += 1) {
    const position = await prisma.universityVicePresidentPosition.findFirstOrThrow({
      where: { positionNumber },
      select: { id: true },
    });
    const user = await provisionLeadershipUser({
      fullName: `University Vice President ${positionNumber}`,
      username: `universityvp${positionNumber}`,
      email: `universityvp${positionNumber}@test.local`,
      roleName: "University Vice President",
      positionId: position.id,
    });
    universityVicePresidentIds.push(user.id);
  }
});

after(async () => {
  await prisma.$disconnect();
});

test("the Peace Forum President submits an account request", async () => {
  const request = await submitAs(
    presidentId,
    "Peace Forum President",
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
  const pendingUser = await prisma.user.findUniqueOrThrow({
    where: { username: "requestedrep" },
    select: { status: true },
  });
  assert.equal(pendingUser.status, "PENDING_AUTHORIZATION");
});

test("the President's Office Chairman submits an account request for an organizational unit role", async () => {
  const unit = await prisma.organizationalUnit.findUniqueOrThrow({
    where: { name: "Campus Police" },
    select: { id: true },
  });
  const request = await submitAs(
    presidentId,
    "Peace Forum President",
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

test("unauthorized creators and forged role names are rejected", async () => {
  const input = await requestInput({
    username: "forgedcreator",
    email: "forgedcreator@test.local",
    roleName: "President's Representative",
  });
  const withRole = {
    ...input,
    roleId: await roleIdByName("President's Representative"),
  };
  // PF Vice President may not create any account requests.
  await assert.rejects(
    () =>
      submitAccountRequest(
        vicePresidentId,
        "Peace Forum Vice President" as never,
        withRole,
      ),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );
  // Secretary cannot create any account requests.
  await assert.rejects(
    () => submitAccountRequest(secretaryId, "Secretary" as never, withRole),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );
  // A forged role label cannot bypass the database role check.
  await assert.rejects(
    () => submitAccountRequest(vicePresidentId, "Peace Forum President", withRole),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );
  await assert.rejects(
    () => submitAccountRequest(secretaryId, "System Administrator", withRole),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );
});

test("the President's Office Chairman receives a notification for each submitted request", async () => {
  const notifications = await prisma.notification.findMany({
    where: {
      recipientId: chairmanId,
      title: "Account request awaiting approval",
    },
  });
  assert.equal(notifications.length, 2);
});

test("the President's Office Chairman approves an account request and the account becomes active", async () => {
  const pending = await prisma.userAccountRequest.findFirstOrThrow({
    where: { username: "requestedrep" },
    select: { id: true },
  });
  const decided = await decideRequest(pending.id, chairmanId, true, {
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
  assert.equal(audit?.actorId, chairmanId);

  const requesterNotified = await prisma.notification.findFirst({
    where: { recipientId: presidentId, title: "Account request approved" },
  });
  assert.ok(requesterNotified, "the requester must be notified of the decision");

  const approvalNotifications = await prisma.notification.findMany({
    where: { title: "Account request approved" },
    select: { recipientId: true },
  });
  const expectedRecipients = [
    chairmanId,
    presidentId,
  ].sort();
  assert.deepEqual(
    approvalNotifications.map(({ recipientId }) => recipientId).sort(),
    expectedRecipients,
  );
  assert.equal(approvalNotifications.length, expectedRecipients.length);
});

test("a second approval attempt cannot reprocess a decided request or duplicate notifications", async () => {
  const decided = await prisma.userAccountRequest.findFirstOrThrow({
    where: { username: "requestedrep" },
    select: { id: true },
  });
  const before = {
    notifications: await prisma.notification.count({
      where: { title: "Account request approved" },
    }),
    decisions: await prisma.accountRequestDecision.count({
      where: { requestId: decided.id },
    }),
    users: await prisma.user.count({ where: { username: "requestedrep" } }),
  };

  await assert.rejects(
    () =>
      decideRequest(decided.id, chairmanId, true, {
        decision: "APPROVED",
        reason: "Duplicate approval attempt",
      }),
    (error: unknown) =>
      error instanceof AccountRequestRepositoryError && error.status === 409,
  );

  assert.equal(
    await prisma.notification.count({
      where: { title: "Account request approved" },
    }),
    before.notifications,
  );
  assert.equal(
    await prisma.accountRequestDecision.count({ where: { requestId: decided.id } }),
    before.decisions,
  );
  assert.equal(
    await prisma.user.count({ where: { username: "requestedrep" } }),
    before.users,
  );
});

test("System Administrator cannot activate or alter pending accounts through ordinary user management", async () => {
  const pending = await submitAs(
    presidentId,
    "Peace Forum President",
    requestInput({
      username: "sapending",
      email: "sapending@test.local",
      roleName: "President's Representative",
    }),
    "President's Representative",
  );
  const accountId = pending.approvedUser?.id;
  assert.ok(accountId, "a pending account record exists");
  const { changeUserStatus } = await import("../backend/users/user-repository");
  const { setManagedUserStatus, renameManagedUser } = await import("../backend/users/user-service");
  const admin = await prisma.user.findFirstOrThrow({
    where: { roles: { some: { role: { name: "System Administrator" } } } },
    select: { id: true },
  });
  await assert.rejects(() => changeUserStatus(admin.id, accountId, "ACTIVE"));
  await assert.rejects(() =>
    setManagedUserStatus(admin.id, accountId, "System Administrator", { status: "ACTIVE" }),
  );
  await assert.rejects(() =>
    renameManagedUser(admin.id, accountId, "System Administrator", { username: "sa-pending-renamed" }),
  );
  const stillPending = await prisma.user.findUniqueOrThrow({
    where: { id: accountId },
    select: { status: true },
  });
  assert.equal(stillPending.status, "PENDING_AUTHORIZATION");
});

test("the President's Office Chairman rejects another account request and the pending account is REJECTED", async () => {
  const pending = await prisma.userAccountRequest.findFirstOrThrow({
    where: { username: "requestedpolice" },
    select: { id: true },
  });
  const decided = await decideRequest(pending.id, chairmanId, true, {
    decision: "REJECTED",
    reason: "Campus police staffing is currently sufficient.",
  });
  assert.equal(decided.status, "REJECTED");
  const rejectedUser = await prisma.user.findFirst({
    where: { username: "requestedpolice" },
    select: { status: true },
  });
  assert.ok(rejectedUser, "a pending account exists");
  assert.equal(rejectedUser?.status, "REJECTED", "rejected accounts stay stored, inactive");
  const requesterNotified = await prisma.notification.findFirst({
    where: { recipientId: presidentId, title: "Account request rejected" },
  });
  assert.ok(requesterNotified);

  const decisionNotifications = await prisma.notification.findMany({
    where: {
      title: {
        in: ["Account request rejected", "Account request returned for correction"],
      },
    },
    select: { recipientId: true },
  });
  assert.deepEqual(
    decisionNotifications.map(({ recipientId }) => recipientId),
    [presidentId],
  );
  assert.equal(
    await prisma.notification.count({
      where: { title: "Account request approved" },
    }),
    2,
    "rejecting a request must not send approval notifications",
  );
});

test("the Peace Forum Vice President cannot approve account requests", async () => {
  await assert.rejects(
    () =>
      decideRequest("any-request-id", vicePresidentId, false, {
        decision: "APPROVED",
        reason: "Attempted approval",
      }),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );
});

test("the Secretary cannot approve account requests", async () => {
  // Secretary can no longer create requests either; it certainly cannot approve.
  assert.equal((await actorRolesFor("pfsec")).some(({ name }) => name === "Secretary"), true);
  await assert.rejects(
    () =>
      decideRequest("any-request-id", secretaryId, false, {
        decision: "APPROVED",
        reason: "Attempted approval",
      }),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );
});

test("University President approves UVP requests only, University VPs & office staff cannot request or approve", async () => {
  officeStaffId = (
    await provisionLeadershipUser({
      fullName: "President's Office Staff",
      username: "officestaff",
      email: "officestaff@test.local",
      roleName: "President's Office Staff",
    })
  ).id;

  for (const username of [
    "officestaff",
    ...universityVicePresidentIds.map((_, index) => `universityvp${index + 1}`),
  ]) {
    const roles = await actorRolesFor(username);
    assert.throws(
      () => getAccountRequestActor(roles),
      (error: unknown) =>
        error instanceof AccountRequestServiceError && error.status === 403,
      `${username} must not be able to view or decide account requests`,
    );
  }

  const upActor = getAccountRequestActor(await actorRolesFor("upresident"));
  assert.equal(upActor.canApprove, true);
  assert.equal(upActor.canRequest, false);

  const pendingPf = await prisma.userAccountRequest.findFirstOrThrow({
    where: { username: "sapending" },
    select: { id: true },
  });
  await assert.rejects(
    () =>
      decideRequest(pendingPf.id, universityPresidentId, true, {
        decision: "APPROVED",
        reason: "University President cannot approve PF accounts",
      }),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );

  await assert.rejects(
    () =>
      decideRequest("any-request-id", officeStaffId, true, {
        decision: "APPROVED",
        reason: "Unauthorized office staff approval",
      }),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );
});

test("the Peace Forum President cannot approve an account request", async () => {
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
      error instanceof AccountRequestServiceError && error.status === 403,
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
    presidentId,
    "Peace Forum President",
    requestInput({
      username: "returneduser",
      email: "returneduser@test.local",
      roleName: "President's Representative",
    }),
    "President's Representative",
  );
  const returned = await decideRequest(request.id, chairmanId, true, {
    decision: "RETURNED_FOR_CORRECTION",
    reason: "Use the correct full name.",
  });
  assert.equal(returned.status, "RETURNED_FOR_CORRECTION");

  const resubmitted = await resubmitAccountRequest(
    request.id,
    presidentId,
    "Peace Forum President",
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

  const returnedNotifications = await prisma.notification.findMany({
    where: { title: "Account request returned for correction" },
    select: { recipientId: true },
  });
  assert.deepEqual(
    returnedNotifications.map(({ recipientId }) => recipientId),
    [presidentId],
  );
  assert.equal(
    await prisma.notification.count({
      where: { title: "Account request approved" },
    }),
    2,
    "resubmitting a returned request must not send approval notifications",
  );
});

test("the notification outbox deduplicates delivery", async () => {
  const dedupeKey = `test:outbox:dedupe:${secretaryId}`;
  for (let index = 0; index < 2; index += 1) {
    await enqueueNotification(prisma, {
      dedupeKey,
      recipientId: secretaryId,
      title: "Outbox deduplicate test",
      message: "only once",
    });
  }

  assert.equal(
    await prisma.notificationOutbox.count({ where: { dedupeKey } }),
    1,
  );
  const firstRun = await processNotificationOutbox();
  assert.ok(firstRun.delivered >= 1);
  await processNotificationOutbox();

  const entry = await prisma.notificationOutbox.findUniqueOrThrow({
    where: { dedupeKey },
    select: { status: true, attempts: true },
  });
  assert.equal(entry.status, "SENT");
  assert.equal(entry.attempts, 1);
  assert.equal(
    await prisma.notification.count({ where: { outboxKey: dedupeKey } }),
    1,
  );
});

test("failed notification outbox entries retry when due", async () => {
  const dedupeKey = `test:outbox:retry:${secretaryId}`;
  await enqueueNotification(prisma, {
    dedupeKey,
    recipientId: secretaryId,
    title: "Outbox retry test",
    message: "recovered",
  });
  await prisma.notificationOutbox.update({
    where: { dedupeKey },
    data: {
      status: "FAILED",
      attempts: 1,
      lastError: "temporary delivery failure",
      nextAttemptAt: new Date(Date.now() - 1000),
    },
  });

  await processNotificationOutbox();

  const entry = await prisma.notificationOutbox.findUniqueOrThrow({
    where: { dedupeKey },
    select: { status: true, attempts: true, lastError: true },
  });
  assert.equal(entry.status, "SENT");
  assert.equal(entry.attempts, 2);
  assert.equal(entry.lastError, null);
  assert.equal(
    await prisma.notification.count({ where: { outboxKey: dedupeKey } }),
    1,
  );
});

test("Secretary and President's Office Staff are denied request creation and authorization history is immutable", async () => {
  const pfVpRoleId = await roleIdByName("Peace Forum Vice President");
  await assert.rejects(
    () =>
      submitAccountRequest(secretaryId, "Secretary" as never, {
        fullName: "Secretary PF VP",
        username: "sec.vp.req",
        email: "sec.vp.req@test.local",
        phoneNumber: null,
        password: "Secret99",
        roleId: pfVpRoleId,
        campusId: null,
        organizationalUnitId: null,
        mustChangePassword: true,
      }),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );

  await assert.rejects(
    () =>
      submitAccountRequest(
        officeStaffId,
        "President's Office Staff" as never,
        {
          fullName: "PO Staff PF VP",
          username: "staff.vp.req",
          email: "staff.vp.req@test.local",
          phoneNumber: null,
          password: "Secret99",
          roleId: pfVpRoleId,
          campusId: null,
          organizationalUnitId: null,
          mustChangePassword: true,
        },
      ),
    (error: unknown) =>
      error instanceof AccountRequestServiceError && error.status === 403,
  );

  const pfReq = await prisma.userAccountRequest.findFirstOrThrow({
    where: { username: "requestedrep" },
    select: { id: true },
  });
  const decision = await prisma.accountRequestDecision.findFirstOrThrow({
    where: { requestId: pfReq.id },
    select: { id: true, previousStatus: true, newStatus: true },
  });
  assert.equal(decision.previousStatus, null);
  assert.equal(decision.newStatus, "PENDING_APPROVAL");
  await assert.rejects(() =>
    prisma.accountRequestDecision.update({
      where: { id: decision.id },
      data: { reason: "Tampered" },
    }),
  );
  await assert.rejects(() =>
    prisma.accountRequestDecision.delete({ where: { id: decision.id } }),
  );
});





