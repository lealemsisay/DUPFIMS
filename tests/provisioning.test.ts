import "./setup-env";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { hashPassword, verifyPassword } from "../src/lib/password";
import {
  ProvisioningError,
  approveProvisioning,
  assignPosition,
  bootstrapFirstChairman,
  createPendingProvisioning,
  listPositions,
  provisionLeadershipAccount,
  reassignPosition,
  setPositionStatus,
  transferPeaceForumPresidency,
  updatePosition,
} from "../backend/users/provisioning-service";
import {
  AccountRequestServiceError,
  decideRequest,
  resubmitAccountRequest,
  submitAccountRequest,
} from "../backend/users/account-request-service";
import {
  AccountRequestRepositoryError,
  decideAccountRequest,
} from "../backend/users/account-request-repository";
import {
  AccountAuthorizationError,
  changeUserRole,
  changeUserStatus,
  renameUserRecord,
  resetUserPassword,
  updateUserRecord,
} from "../backend/users/user-repository";
import {
  UserManagementError,
  changeUserRoleAuthorized,
  editManagedUser,
  renameManagedUser,
  resetManagedUserPassword,
  setManagedUserStatus,
} from "../backend/users/user-service";
import {
  PasswordResetError,
  issuePasswordResetToken,
} from "../backend/users/password-reset-service";
import { importStudents } from "../backend/students/student-service";
import { resetTestDatabase } from "./helpers/test-db";
import {
  createCampusFixture,
  createFixtureUser,
  roleIdByName,
  userIdByUsername,
} from "./helpers/fixtures";

const origin = "http://localhost:3000";
let server: Server | undefined;
let baseUrl: string;
let adminId: string;
let chairmanId: string;
let testCampusId: string;
let preExistingActiveUserId: string;

function request(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string } = {},
) {
  return fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      origin,
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

async function login(username: string, password: string) {
  const response = await request("/api/auth/login", {
    method: "POST",
    body: { username, password },
  });
  return response;
}

function sessionCookieFrom(response: Response) {
  return response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .find((entry) => entry.startsWith("dupfims_session="));
}

before(async () => {
  await resetTestDatabase();
  adminId = await userIdByUsername("systemadmin");
  testCampusId = (await createCampusFixture()).id;
  // Create an existing ACTIVE user before any Chairman bootstrap or provisioning
  // to verify existing active accounts are always preserved intact.
  const existing = await createFixtureUser({
    fullName: "Pre-existing Active Staff",
    username: "preactive.staff",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
  preExistingActiveUserId = existing.id;

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

test("bootstraps the first active President's Office Chairman safely and rejects a second bootstrap", async () => {
  const chairman = await bootstrapFirstChairman(adminId, {
    fullName: "First Office Chairman",
    username: "chairman",
    email: "chairman@test.local",
    password: "Temp1234",
  });
  chairmanId = chairman.id;

  assert.equal(chairman.status, "ACTIVE");
  assert.equal(chairman.mustChangePassword, true);
  assert.deepEqual(chairman.campuses, []);
  assert.equal(chairman.roles[0]?.role.name, "President's Office Chairman");

  await assert.rejects(
    () =>
      bootstrapFirstChairman(adminId, {
        fullName: "Second Office Chairman",
        username: "chairman2",
        email: "chairman2@test.local",
        password: "Temp1234",
      }),
    (error: unknown) => error instanceof ProvisioningError && error.status === 409,
  );

  // Existing active user was preserved untouched.
  const preserved = await prisma.user.findUniqueOrThrow({
    where: { id: preExistingActiveUserId },
    select: { status: true, roles: { select: { role: { select: { name: true } } } } },
  });
  assert.equal(preserved.status, "ACTIVE");
  assert.equal(preserved.roles[0]?.role.name, "Peace Values Education");
});

test("a University Vice President account cannot be provisioned before an active Peace Forum President exists", async () => {
  const positions = await prisma.universityVicePresidentPosition.findMany({
    orderBy: { positionNumber: "asc" },
  });
  await assert.rejects(
    () =>
      createPendingProvisioning(adminId, {
        fullName: "Early Vice President",
        username: "earlyvp",
        email: "earlyvp@test.local",
        phoneNumber: null,
        password: "Temp1234",
        roleId: "",
        campusId: null,
        positionId: positions[0].id,
      }).catch(async () =>
        createPendingProvisioning(adminId, {
          fullName: "Early Vice President",
          username: "earlyvp",
          email: "earlyvp@test.local",
          phoneNumber: null,
          password: "Temp1234",
          roleId: await roleIdByName("University Vice President"),
          campusId: null,
          positionId: positions[0].id,
        }),
      ),
    (error: unknown) => error instanceof ProvisioningError && error.status === 409,
  );
});

test("createPendingProvisioning and provisionLeadershipAccount create PENDING_AUTHORIZATION without pre-assigning roles, exclusiveKey, campus, or VP", async () => {
  const pfPresidentRoleId = await roleIdByName("Peace Forum President");
  const pending = await provisionLeadershipAccount(adminId, {
    fullName: "Peace Forum President",
    username: "pfpresident",
    email: "pfpresident@test.local",
    phoneNumber: "+251911000001",
    password: "Temp1234",
    roleId: pfPresidentRoleId,
    campusId: null,
    positionId: null,
  });

  assert.equal(pending.status, "PENDING_AUTHORIZATION");
  assert.equal(pending.mustChangePassword, true);
  assert.deepEqual(pending.roles, []);
  assert.deepEqual(pending.campuses, []);
  assert.equal(pending.universityVicePresidentPosition, null);
  assert.ok(pending.requestId);
  assert.equal(pending.request.status, "PENDING_APPROVAL");
  assert.equal(pending.request.approvedUser?.id, pending.id);
  assert.equal(pending.request.decisions[0]?.action, "SUBMITTED");
  assert.equal(pending.request.decisions[0]?.newStatus, "PENDING_APPROVAL");

  const stored = await prisma.user.findUniqueOrThrow({
    where: { id: pending.id },
    select: {
      status: true,
      passwordHash: true,
      roles: true,
      campuses: true,
      organizationalUnits: true,
      universityVicePresidentPosition: true,
    },
  });
  assert.equal(stored.status, "PENDING_AUTHORIZATION");
  assert.match(stored.passwordHash, /^\$2[aby]\$/);
  assert.equal(await verifyPassword("Temp1234", stored.passwordHash), true);
  assert.equal(stored.roles.length, 0);
  assert.equal(stored.campuses.length, 0);
  assert.equal(stored.organizationalUnits.length, 0);
  assert.equal(stored.universityVicePresidentPosition, null);

  // Pending account cannot log in or obtain a session.
  const deniedLogin = await login("pfpresident", "Temp1234");
  assert.equal(deniedLogin.status, 401);

  // System Administrator cannot approve, activate, edit, rename, changeRole, or reset pending user.
  await assert.rejects(
    () => approveProvisioning(pending.requestId, adminId),
    (error: unknown) => error instanceof ProvisioningError && error.status === 403,
  );
  await assert.rejects(
    () => decideRequest(pending.requestId, adminId, true, { decision: "APPROVED", reason: "SA bypass" }),
    (error: unknown) => error instanceof AccountRequestServiceError && error.status === 403,
  );
  await assert.rejects(
    () => decideAccountRequest(pending.requestId, adminId, "APPROVED", "SA repo bypass"),
    (error: unknown) => error instanceof AccountRequestRepositoryError && error.status === 403,
  );
  await assert.rejects(() => changeUserStatus(adminId, pending.id, "ACTIVE"), AccountAuthorizationError);
  await assert.rejects(
    () => setManagedUserStatus(adminId, pending.id, "System Administrator", { status: "ACTIVE" }),
    UserManagementError,
  );
  await assert.rejects(
    () =>
      changeUserRoleAuthorized(adminId, pending.id, {
        roleId: pfPresidentRoleId,
        confirm: true,
        reason: "SA bypass",
      }),
    UserManagementError,
  );
  await assert.rejects(
    () => changeUserRole(adminId, pending.id, pfPresidentRoleId, "Peace Forum President", null, "bypass"),
    AccountAuthorizationError,
  );
  await assert.rejects(
    () =>
      editManagedUser(adminId, pending.id, "System Administrator", {
        fullName: "Tampered",
        email: "pfpresident@test.local",
        phoneNumber: null,
        campusId: null,
        organizationalUnitId: null,
      }),
    UserManagementError,
  );
  await assert.rejects(
    () =>
      updateUserRecord(adminId, pending.id, {
        fullName: "Tampered",
        email: "pfpresident@test.local",
        phoneNumber: null,
        campusId: null,
        organizationalUnitId: null,
      }),
    AccountAuthorizationError,
  );
  await assert.rejects(
    () => renameManagedUser(adminId, pending.id, "System Administrator", { username: "tampered" }),
    UserManagementError,
  );
  await assert.rejects(
    () => renameUserRecord(adminId, pending.id, "tampered"),
    AccountAuthorizationError,
  );
  await assert.rejects(
    () => resetManagedUserPassword(adminId, pending.id, "System Administrator", { password: "NewPass1" }),
    UserManagementError,
  );
  await assert.rejects(
    () => resetUserPassword(adminId, pending.id, "hash"),
    AccountAuthorizationError,
  );
  await assert.rejects(
    () => issuePasswordResetToken(adminId, pending.id),
    (error: unknown) => error instanceof PasswordResetError && error.status === 403,
  );
});

test("only active President's Office Chairman can approve pending provisioning via approveProvisioning", async () => {
  const req = await prisma.userAccountRequest.findFirstOrThrow({
    where: { username: "pfpresident" },
    select: { id: true, approvedUserId: true },
  });

  // Chairman approves in separate serializable transaction.
  const approved = await approveProvisioning(
    req.id,
    chairmanId,
    "Verified Peace Forum President appointment.",
  );
  assert.equal(approved.status, "APPROVED");
  assert.equal(approved.approvedUser?.status, "ACTIVE");

  const activeUser = await prisma.user.findUniqueOrThrow({
    where: { id: req.approvedUserId! },
    select: {
      status: true,
      mustChangePassword: true,
      roles: { select: { exclusiveKey: true, role: { select: { id: true, name: true } } } },
      campuses: true,
    },
  });
  assert.equal(activeUser.status, "ACTIVE");
  assert.equal(activeUser.mustChangePassword, true);
  assert.equal(activeUser.roles[0]?.role.name, "Peace Forum President");
  assert.equal(activeUser.roles[0]?.exclusiveKey, activeUser.roles[0]?.role.id);
  assert.deepEqual(activeUser.campuses, []);

  // Verify required audit actions + decision history.
  const audits = await prisma.auditLog.findMany({
    where: { entityId: { in: [req.id, req.approvedUserId!] } },
    select: { action: true, detail: true },
  });
  const actions = new Set(audits.map((a) => a.action));
  assert.ok(actions.has("ACCOUNT_REQUEST_SUBMITTED"));
  assert.ok(actions.has("ACCOUNT_REQUEST_APPROVED"));
  assert.ok(actions.has("USER_ROLE_CHANGED"));
  assert.ok(actions.has("USER_ACTIVATED"));
  assert.ok(actions.has("USER_AUTHORIZED_ACTIVATED"));

  const approvedAudit = audits.find((a) => a.action === "ACCOUNT_REQUEST_APPROVED")
    ?.detail as Record<string, unknown>;
  assert.equal(approvedAudit.previousStatus, "PENDING_APPROVAL");
  assert.equal(approvedAudit.newStatus, "APPROVED");
  assert.equal(approvedAudit.accountPreviousStatus, "PENDING_AUTHORIZATION");
  assert.equal(approvedAudit.accountNewStatus, "ACTIVE");
  assert.equal(approvedAudit.approver, chairmanId);
  assert.equal(approvedAudit.creator, adminId);
  assert.equal(approvedAudit.requester, adminId);
  assert.ok(approvedAudit.timestamp);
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
});

test("the System Administrator edits all five official position titles without duplicating positions", async () => {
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
  assert.equal(await prisma.universityVicePresidentPosition.count(), 5);
});

test("VP provisioning does NOT assign position or emit POSITION_ASSIGNED until Chairman approves", async () => {
  const positions = await listPositions();
  const vpRoleId = await roleIdByName("University Vice President");
  const createdRequests: Array<{ requestId: string; userId: string; positionId: string }> = [];

  for (const [index, position] of positions.entries()) {
    const pending = await createPendingProvisioning(adminId, {
      fullName: `University Vice President ${index + 1}`,
      username: `vp${index + 1}`,
      email: `vp${index + 1}@test.local`,
      phoneNumber: null,
      password: "Temp1234",
      roleId: vpRoleId,
      campusId: null,
      positionId: position.id,
    });
    assert.equal(pending.status, "PENDING_AUTHORIZATION");
    assert.equal(pending.universityVicePresidentPosition, null);
    assert.equal(pending.request.positionId, position.id);
    createdRequests.push({
      requestId: pending.requestId,
      userId: pending.id,
      positionId: position.id,
    });
  }

  // Before approval, zero positions are assigned and zero POSITION_ASSIGNED audits exist.
  assert.equal(
    await prisma.universityVicePresidentPosition.count({
      where: { assignedUserId: { not: null } },
    }),
    0,
  );
  assert.equal(
    await prisma.auditLog.count({ where: { action: "POSITION_ASSIGNED" } }),
    0,
  );

  for (const item of createdRequests) {
    const approved = await approveProvisioning(
      item.requestId,
      chairmanId,
      "Approved University Vice President.",
    );
    assert.equal(approved.status, "APPROVED");
    assert.equal(approved.approvedUser?.status, "ACTIVE");
  }

  const assigned = await prisma.universityVicePresidentPosition.findMany({
    where: { assignedUserId: { not: null } },
  });
  assert.equal(assigned.length, 5);
  assert.equal(
    new Set(assigned.map((position) => position.assignedUserId)).size,
    5,
  );
  assert.equal(
    await prisma.auditLog.count({ where: { action: "POSITION_ASSIGNED" } }),
    5,
  );
});

test("competing pending VP requests roll back atomically on conflict without partial ACTIVE or role assignment", async () => {
  const positions = await listPositions();
  const target = positions[3];
  const vpRoleId = await roleIdByName("University Vice President");

  // Temporarily free target position (test DB only) to stage two competing pending requests.
  const oldHolderId = target.assignedUser!.id;
  await prisma.universityVicePresidentPosition.update({
    where: { id: target.id },
    data: { assignedUserId: null },
  });

  const first = await createPendingProvisioning(adminId, {
    fullName: "First VP Candidate",
    username: "vp.first",
    email: "vp.first@test.local",
    phoneNumber: null,
    password: "Temp1234",
    roleId: vpRoleId,
    campusId: null,
    positionId: target.id,
  });
  const second = await createPendingProvisioning(adminId, {
    fullName: "Second VP Candidate",
    username: "vp.second",
    email: "vp.second@test.local",
    phoneNumber: null,
    password: "Temp1234",
    roleId: vpRoleId,
    campusId: null,
    positionId: target.id,
  });

  await approveProvisioning(first.requestId, chairmanId, "First candidate approved.");

  await assert.rejects(
    () => approveProvisioning(second.requestId, chairmanId, "Second candidate conflict."),
    (error: unknown) => error instanceof ProvisioningError && error.status === 409,
  );

  // Second candidate must remain PENDING_AUTHORIZATION with zero roles and zero position assignment.
  const secondUser = await prisma.user.findUniqueOrThrow({
    where: { id: second.id },
    select: { status: true, roles: true, universityVicePresidentPosition: true },
  });
  assert.equal(secondUser.status, "PENDING_AUTHORIZATION");
  assert.equal(secondUser.roles.length, 0);
  assert.equal(secondUser.universityVicePresidentPosition, null);

  const secondReq = await prisma.userAccountRequest.findUniqueOrThrow({
    where: { id: second.requestId },
    select: { status: true },
  });
  assert.equal(secondReq.status, "PENDING_APPROVAL");

  // Restore position holder cleanup check.
  assert.notEqual(oldHolderId, first.id);

  // Exclusive role conflict at approval rolls back atomically with no partial ACTIVE or UserRole.
  const secRoleId = await roleIdByName("Secretary");
  const secOne = await submitAccountRequest(
    await userIdByUsername("pfpresident"),
    "Peace Forum President",
    {
      fullName: "First Secretary",
      username: "sec.one",
      email: "sec.one@test.local",
      phoneNumber: null,
      password: "Temp1234",
      roleId: secRoleId,
      campusId: null,
      organizationalUnitId: null,
      mustChangePassword: true,
    },
  );
  const secTwo = await submitAccountRequest(
    await userIdByUsername("pfpresident"),
    "Peace Forum President",
    {
      fullName: "Second Secretary",
      username: "sec.two",
      email: "sec.two@test.local",
      phoneNumber: null,
      password: "Temp1234",
      roleId: secRoleId,
      campusId: null,
      organizationalUnitId: null,
      mustChangePassword: true,
    },
  );
  await approveProvisioning(secOne.id, chairmanId, "Approve first Secretary.");
  await assert.rejects(
    () => approveProvisioning(secTwo.id, chairmanId, "Duplicate Secretary conflict."),
    (error: unknown) => error instanceof ProvisioningError && error.status === 409,
  );
  const secTwoUser = await prisma.user.findUniqueOrThrow({
    where: { username: "sec.two" },
    select: { status: true, roles: true },
  });
  assert.equal(secTwoUser.status, "PENDING_AUTHORIZATION");
  assert.equal(secTwoUser.roles.length, 0);
});

test("reject and return/resubmit flows work end-to-end including positionId updates and notifications", async () => {
  const positions = await listPositions();
  const staffRoleId = await roleIdByName("President's Office Staff");
  const upRoleId = await roleIdByName("University President");

  // Reject flow: creates PENDING_AUTHORIZATION -> REJECTED with no role/campus/VP.
  const toReject = await createPendingProvisioning(adminId, {
    fullName: "Rejected Staff",
    username: "rejected.staff",
    email: "rejected.staff@test.local",
    phoneNumber: null,
    password: "Temp1234",
    roleId: staffRoleId,
    campusId: null,
    positionId: null,
  });
  await assert.rejects(
    () =>
      decideRequest(toReject.requestId, chairmanId, true, {
        decision: "REJECTED",
        reason: "   ",
      }),
    (error: unknown) => error instanceof AccountRequestRepositoryError && error.status === 400,
  );

  const rejected = await decideRequest(toReject.requestId, chairmanId, true, {
    decision: "REJECTED",
    reason: "Position not budgeted.",
  });
  assert.equal(rejected.status, "REJECTED");
  const rejectedUser = await prisma.user.findUniqueOrThrow({
    where: { id: toReject.id },
    select: { status: true, roles: true, campuses: true },
  });
  assert.equal(rejectedUser.status, "REJECTED");
  assert.equal(rejectedUser.roles.length, 0);
  assert.equal(rejectedUser.campuses.length, 0);
  assert.equal((await login("rejected.staff", "Temp1234")).status, 401);

  // Return + correct + resubmit flow (with positionId update!).
  const vpRoleId = await roleIdByName("University Vice President");
  // Free position[2] so we can switch from position[2] -> position[3] or vice versa;
  // currently positions[0], [1], [2], [4] are assigned and [3] is assigned to vp.first.
  // Let's free position[2] and position[4] to test switching positionId on correction!
  await prisma.universityVicePresidentPosition.update({
    where: { id: positions[2].id },
    data: { assignedUserId: null },
  });
  await prisma.universityVicePresidentPosition.update({
    where: { id: positions[4].id },
    data: { assignedUserId: null },
  });

  const toReturn = await createPendingProvisioning(adminId, {
    fullName: "Returned VP",
    username: "returned.vp",
    email: "returned.vp@test.local",
    phoneNumber: null,
    password: "Temp1234",
    roleId: vpRoleId,
    campusId: null,
    positionId: positions[2].id,
  });

  const returned = await decideRequest(toReturn.requestId, chairmanId, true, {
    decision: "RETURNED_FOR_CORRECTION",
    reason: "Switch to Finance VP position and fix full name.",
  });
  assert.equal(returned.status, "RETURNED_FOR_CORRECTION");
  assert.equal(
    (await prisma.user.findUniqueOrThrow({ where: { id: toReturn.id }, select: { status: true } }))
      .status,
    "PENDING_AUTHORIZATION",
  );

  // Duplicate check on resubmit rejects existing username.
  await assert.rejects(
    () =>
      resubmitAccountRequest(toReturn.requestId, adminId, "System Administrator", {
        fullName: "Duplicate Name",
        username: "preactive.staff",
        email: "returned.vp@test.local",
        phoneNumber: null,
        password: "Temp1234",
        roleId: vpRoleId,
        campusId: null,
        organizationalUnitId: null,
        positionId: positions[4].id,
        mustChangePassword: true,
      }),
    (error: unknown) => error instanceof AccountRequestRepositoryError && error.status === 409,
  );

  // Valid correction + resubmission updates positionId and notifies Chairman + requester.
  const resubmitted = await resubmitAccountRequest(
    toReturn.requestId,
    adminId,
    "System Administrator",
    {
      fullName: "Returned VP Corrected",
      username: "returned.vp",
      email: "returned.vp@test.local",
      phoneNumber: null,
      password: "Temp1234",
      roleId: vpRoleId,
      campusId: null,
      organizationalUnitId: null,
      positionId: positions[4].id,
      mustChangePassword: true,
    },
  );
  assert.equal(resubmitted.status, "PENDING_APPROVAL");
  assert.equal(resubmitted.fullName, "Returned VP Corrected");
  assert.equal(resubmitted.positionId, positions[4].id);

  // Notifications: Chairman + requester (adminId) notified on resubmission; PF President NOT notified as authorizer.
  const pfPresidentId = await userIdByUsername("pfpresident");
  const resubmitNotifs = await prisma.notification.findMany({
    where: {
      title: { in: ["Updated account request awaiting approval", "Account request resubmitted"] },
    },
    select: { recipientId: true },
  });
  assert.ok(resubmitNotifs.some((n) => n.recipientId === chairmanId));
  assert.ok(resubmitNotifs.some((n) => n.recipientId === adminId));
  assert.ok(!resubmitNotifs.some((n) => n.recipientId === pfPresidentId));

  // Approve resubmitted request -> assigns corrected position[4]!
  const approvedAfterResubmit = await approveProvisioning(
    toReturn.requestId,
    chairmanId,
    "Approved after correction.",
  );
  assert.equal(approvedAfterResubmit.status, "APPROVED");
  const pos4 = await prisma.universityVicePresidentPosition.findUniqueOrThrow({
    where: { id: positions[4].id },
    select: { assignedUserId: true },
  });
  assert.equal(pos4.assignedUserId, toReturn.id);

  // Immutable AccountRequestDecision history preserved without cascade delete.
  const decisions = await prisma.accountRequestDecision.findMany({
    where: { requestId: toReturn.requestId },
    orderBy: { createdAt: "asc" },
    select: { id: true, action: true, previousStatus: true, newStatus: true },
  });
  assert.deepEqual(
    decisions.map((d) => d.action),
    ["SUBMITTED", "RETURNED_FOR_CORRECTION", "RESUBMITTED", "APPROVED"],
  );
  await assert.rejects(() =>
    prisma.accountRequestDecision.update({
      where: { id: decisions[0].id },
      data: { reason: "tampered" },
    }),
  );
  await assert.rejects(() =>
    prisma.accountRequestDecision.delete({ where: { id: decisions[0].id } }),
  );
  await assert.rejects(() =>
    prisma.userAccountRequest.delete({ where: { id: toReturn.requestId } }),
  );

  // Provision and approve University President too.
  const upReq = await createPendingProvisioning(adminId, {
    fullName: "University President",
    username: "upresident",
    email: "upresident@test.local",
    phoneNumber: null,
    password: "Temp1234",
    roleId: upRoleId,
    campusId: null,
    positionId: null,
  });
  await approveProvisioning(upReq.requestId, chairmanId, "University President approved.");
});

test("creator policy strictly enforces role-target matrix in backend and API and rejects forged roles", async () => {
  const pfPresidentId = await userIdByUsername("pfpresident");
  const pfPresidentRoleId = await roleIdByName("Peace Forum President");
  const pfVpRoleId = await roleIdByName("Peace Forum Vice President");
  const secretaryRoleId = await roleIdByName("Secretary");
  const repRoleId = await roleIdByName("President's Representative");
  const staffRoleId = await roleIdByName("President's Office Staff");
  const womenRoleId = await roleIdByName("Women Affairs");
  const womenUnit = await prisma.organizationalUnit.findUniqueOrThrow({
    where: { name: "Women Affairs" },
    select: { id: true },
  });

  const pfVpActor = await createFixtureUser({
    fullName: "Existing PF VP",
    username: "existing.pfvp",
    roleName: "Peace Forum Vice President",
    password: "Temp1234",
  });
  const secActor = await createFixtureUser({
    fullName: "Existing Secretary",
    username: "existing.sec",
    roleName: "Secretary",
    password: "Temp1234",
  });
  const poStaffActor = await createFixtureUser({
    fullName: "Existing PO Staff",
    username: "existing.postaff",
    roleName: "President's Office Staff",
    password: "Temp1234",
  });

  // 1. SA cannot create PF executive member or System Administrator.
  await assert.rejects(
    () =>
      createPendingProvisioning(adminId, {
        fullName: "SA Denied Exec",
        username: "sa.denied.exec",
        email: "sa.denied.exec@test.local",
        phoneNumber: null,
        password: "Temp1234",
        roleId: womenRoleId,
        campusId: testCampusId,
        organizationalUnitId: womenUnit.id,
        positionId: null,
      }),
    (error: unknown) => error instanceof ProvisioningError && error.status === 403,
  );
  await assert.rejects(
    () =>
      createPendingProvisioning(adminId, {
        fullName: "SA Denied Admin",
        username: "sa.denied.admin",
        email: "sa.denied.admin@test.local",
        phoneNumber: null,
        password: "Temp1234",
        roleId: "",
        campusId: null,
        positionId: null,
      }).catch(async () =>
        createPendingProvisioning(adminId, {
          fullName: "SA Denied Admin",
          username: "sa.denied.admin",
          email: "sa.denied.admin@test.local",
          phoneNumber: null,
          password: "Temp1234",
          roleId: await roleIdByName("System Administrator"),
          campusId: null,
          positionId: null,
        }),
      ),
    (error: unknown) => error instanceof ProvisioningError && error.status === 400,
  );

  // 2. Peace Forum President: pending for PF executive members only.
  const pfCreated = await submitAccountRequest(pfPresidentId, "Peace Forum President", {
    fullName: "PF Women Officer",
    username: "pf.women",
    email: "pf.women@test.local",
    phoneNumber: null,
    password: "Temp1234",
    roleId: womenRoleId,
    campusId: testCampusId,
    organizationalUnitId: womenUnit.id,
    mustChangePassword: true,
  });
  assert.equal(pfCreated.status, "PENDING_APPROVAL");
  await assert.rejects(
    () =>
      submitAccountRequest(pfPresidentId, "Peace Forum President", {
        fullName: "PF Denied PO Staff",
        username: "pf.denied.staff",
        email: "pf.denied.staff@test.local",
        phoneNumber: null,
        password: "Temp1234",
        roleId: staffRoleId,
        campusId: null,
        organizationalUnitId: null,
        mustChangePassword: true,
      }),
    (error: unknown) => error instanceof AccountRequestServiceError && error.status === 403,
  );
  await assert.rejects(
    () =>
      submitAccountRequest(pfPresidentId, "Peace Forum President", {
        fullName: "PF Denied President",
        username: "pf.denied.pres",
        email: "pf.denied.pres@test.local",
        phoneNumber: null,
        password: "Temp1234",
        roleId: pfPresidentRoleId,
        campusId: null,
        organizationalUnitId: null,
        mustChangePassword: true,
      }),
    (error: unknown) => error instanceof AccountRequestServiceError && error.status === 403,
  );

  // 3. Secretary: pending for PF Vice Presidents ONLY.
  const secCreatedVp = await submitAccountRequest(secActor.id, "Secretary", {
    fullName: "Secretary Requested PF VP",
    username: "sec.pfvp",
    email: "sec.pfvp@test.local",
    phoneNumber: null,
    password: "Temp1234",
    roleId: pfVpRoleId,
    campusId: null,
    organizationalUnitId: null,
    mustChangePassword: true,
  });
  assert.equal(secCreatedVp.status, "PENDING_APPROVAL");
  assert.equal(secCreatedVp.role.name, "Peace Forum Vice President");
  for (const deniedRoleId of [repRoleId, secretaryRoleId, womenRoleId, staffRoleId]) {
    await assert.rejects(
      () =>
        submitAccountRequest(secActor.id, "Secretary", {
          fullName: "Secretary Denied",
          username: "sec.denied",
          email: "sec.denied@test.local",
          phoneNumber: null,
          password: "Temp1234",
          roleId: deniedRoleId,
          campusId: deniedRoleId === womenRoleId ? testCampusId : null,
          organizationalUnitId: deniedRoleId === womenRoleId ? womenUnit.id : null,
          mustChangePassword: true,
        }),
      (error: unknown) => error instanceof AccountRequestServiceError && error.status === 403,
    );
  }

  // 4. President's Office Staff: pending for PF Vice Presidents ONLY.
  const poStaffCreatedVp = await submitAccountRequest(
    poStaffActor.id,
    "President's Office Staff",
    {
      fullName: "PO Staff Requested PF VP",
      username: "postaff.pfvp",
      email: "postaff.pfvp@test.local",
      phoneNumber: null,
      password: "Temp1234",
      roleId: pfVpRoleId,
      campusId: null,
      organizationalUnitId: null,
      mustChangePassword: true,
    },
  );
  assert.equal(poStaffCreatedVp.status, "PENDING_APPROVAL");
  assert.equal(poStaffCreatedVp.role.name, "Peace Forum Vice President");
  await assert.rejects(
    () =>
      submitAccountRequest(poStaffActor.id, "President's Office Staff", {
        fullName: "PO Staff Denied Rep",
        username: "postaff.denied",
        email: "postaff.denied@test.local",
        phoneNumber: null,
        password: "Temp1234",
        roleId: repRoleId,
        campusId: null,
        organizationalUnitId: null,
        mustChangePassword: true,
      }),
    (error: unknown) => error instanceof AccountRequestServiceError && error.status === 403,
  );

  // 5. Peace Forum Vice President + forged roles are rejected everywhere.
  await assert.rejects(
    () =>
      submitAccountRequest(pfVpActor.id, "Peace Forum President", {
        fullName: "Forged PF VP",
        username: "forged.pfvp",
        email: "forged.pfvp@test.local",
        phoneNumber: null,
        password: "Temp1234",
        roleId: pfVpRoleId,
        campusId: null,
        organizationalUnitId: null,
        mustChangePassword: true,
      }),
    (error: unknown) => error instanceof AccountRequestServiceError && error.status === 403,
  );

  // 6. President's Office Chairman can submit pending AND authorize other requests.
  const chairmanCreated = await submitAccountRequest(
    chairmanId,
    "President's Office Chairman",
    {
      fullName: "Chairman Requested Rep",
      username: "chairman.rep",
      email: "chairman.rep@test.local",
      phoneNumber: null,
      password: "Temp1234",
      roleId: repRoleId,
      campusId: null,
      organizationalUnitId: null,
      mustChangePassword: true,
    },
  );
  assert.equal(chairmanCreated.status, "PENDING_APPROVAL");

  // 7. HTTP API check: PF President cannot approve via POST /api/account-requests/:id/decision.
  await prisma.user.update({
    where: { id: pfPresidentId },
    data: { mustChangePassword: false },
  });
  const pfLogin = await login("pfpresident", "Temp1234");
  assert.equal(pfLogin.status, 200);
  const pfCookie = sessionCookieFrom(pfLogin)!;
  const apiDenied = await request(
    `/api/account-requests/${secCreatedVp.id}/decision`,
    {
      method: "POST",
      cookie: pfCookie,
      body: { decision: "APPROVED", reason: "PF President unauthorized approval" },
    },
  );
  assert.equal(apiDenied.status, 403);
});

test("database invariants, deactivated VP positions, reassignment, and Presidency succession work safely", async () => {
  const positions = await listPositions();
  const target = positions[2]; // freed earlier
  assert.equal(target.assignedUser, null);

  const unassignedVp = await prisma.user.create({
    data: {
      username: "unassignedvp",
      email: "unassignedvp@test.local",
      fullName: "Unassigned VP",
      passwordHash: await hashPassword("Temp1234"),
      status: "ACTIVE",
      mustChangePassword: false,
      roles: { create: { roleId: await roleIdByName("University Vice President") } },
    },
    select: { id: true },
  });

  await setPositionStatus(adminId, target.id, { isActive: false });
  await assert.rejects(
    () => assignPosition(adminId, target.id, { userId: unassignedVp.id }),
    (error: unknown) => error instanceof ProvisioningError && error.status === 409,
  );
  await setPositionStatus(adminId, target.id, { isActive: true });
  const assigned = await assignPosition(adminId, target.id, {
    userId: unassignedVp.id,
  });
  assert.equal(assigned.assignedUser?.id, unassignedVp.id);

  // Reassign VP to vacant position[3]? Currently [3] is held by vp.first; use a free one or swap:
  await prisma.universityVicePresidentPosition.update({
    where: { id: positions[0].id },
    data: { assignedUserId: null },
  });
  const reassigned = await reassignPosition(adminId, target.id, {
    toPositionId: positions[0].id,
  });
  assert.equal(reassigned.from.assignedUser, null);
  assert.equal(reassigned.to.assignedUser?.id, unassignedVp.id);

  // DB rejects duplicate exclusive role and campus on university-wide account.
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
  await assert.rejects(() =>
    prisma.userCampus.create({
      data: { userId: unassignedVp.id, campusId: testCampusId },
    }),
  );

  // Leadership succession transfers Peace Forum Presidency without activating pending accounts.
  const predecessorId = await userIdByUsername("pfpresident");
  const successorId = await userIdByUsername("vp1");
  const succession = await transferPeaceForumPresidency(adminId, {
    successorUserId: successorId,
    reason: "Phase 1A succession verification",
  });
  assert.equal(succession.predecessor.id, predecessorId);
  assert.equal(succession.successor.id, successorId);
  assert.equal(
    (await prisma.user.findUniqueOrThrow({ where: { id: predecessorId }, select: { status: true } }))
      .status,
    "INACTIVE",
  );
});

test("student ID/password provisioning remains unchanged and activates immediately", async () => {
  const pfSuccessorId = await userIdByUsername("vp1");
  const csv = [
    "Student ID,Full name,Department,Campus,Program,Academic year",
    "STU-9101,Student Exemption,Peace Studies,TESTCAMPUS,BA Peace,2026/2027",
  ].join("\n");

  const imported = await importStudents(pfSuccessorId, {
    fileName: "students.csv",
    contentBase64: Buffer.from(csv, "utf8").toString("base64"),
    roleName: "President's Office Staff",
    createAccounts: true,
  });
  assert.equal(imported.imported, 1);
  assert.equal(imported.accountsCreated, 1);

  const studentUser = await prisma.user.findUniqueOrThrow({
    where: { username: "STU-9101" },
    select: { status: true, mustChangePassword: true, passwordHash: true },
  });
  assert.equal(studentUser.status, "ACTIVE");
  assert.equal(studentUser.mustChangePassword, true);
  assert.equal(await verifyPassword("STU-9101", studentUser.passwordHash), true);

  const studentLogin = await login("STU-9101", "STU-9101");
  assert.equal(studentLogin.status, 200);
  const body = (await studentLogin.json()) as { redirectTo: string };
  assert.equal(body.redirectTo, "/change-password");
});
