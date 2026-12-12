import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser } from "./helpers/fixtures";
import {
  expectedRolePermissions,
  roleNames,
  type RoleName,
} from "./helpers/role-permissions";

/**
 * Phase 2 exhaustive authorization matrix.
 *
 * Every seeded role is exercised against the real Express app and the real
 * role/permission graph in PostgreSQL. Expected capabilities are declared here
 * independently of the backend code so that a drift in either the seed or an
 * authorization check fails the suite.
 */

const keyByRole = new Map<RoleName, string>();
const ids = new Map<string, string>();
const cookies = new Map<string, string>();
const permissionsByKey = new Map<string, Set<string>>();
const SA_KEY = "role.system-administrator";

let server: Server;
let baseUrl: string;
let campusA = "";
let campusB = "";
let studentAId = "";
let studentBId = "";
let caseAId = "";
let caseBId = "";
let standardAuthorId = "";
let standardViewerId = "";
const explicitAuditIds: Record<string, string> = {};

function keyForRole(role: RoleName) {
  return role === "System Administrator" ? SA_KEY : keyByRole.get(role)!;
}
function permissionsFor(key: string) {
  return permissionsByKey.get(key)!;
}

async function login(username: string, password = "Temp1234") {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { origin: "http://localhost:3000", "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (response.status !== 200) return { cookie: "", status: response.status };
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .find((value) => value.startsWith("dupfims_session="))!;
  return { cookie, status: response.status };
}

async function api(
  cookie: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: {
      origin: "http://localhost:3000",
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const body = await response.json().catch(() => null);
  // Test-only generic JSON envelope; individual assertions narrow the shape.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, body: body as any };
}

function roleUserKey(role: RoleName) {
  return keyForRole(role);
}

async function createMatrixUser(input: {
  key: string;
  username: string;
  fullName: string;
  roleName: string;
}) {
  const user = await createFixtureUser({
    fullName: input.fullName,
    username: input.username,
    roleName: input.roleName,
    password: "Temp1234",
  });
  ids.set(input.key, user.id);
  const loginResult = await login(input.username);
  assert.equal(loginResult.status, 200, `${input.username} must be able to sign in`);
  cookies.set(input.key, loginResult.cookie);
  const role = await prisma.role.findUniqueOrThrow({
    where: { name: input.roleName },
    select: { permissions: { select: { permission: { select: { key: true } } } } },
  });
  permissionsByKey.set(
    input.key,
    new Set(role.permissions.map(({ permission }) => permission.key)),
  );
  return user;
}

before(async () => {
  await resetTestDatabase();

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;

  const campuses = await prisma.campus.createManyAndReturn({
    data: [
      { code: "MATRIX-A", name: "Matrix Campus A" },
      { code: "MATRIX-B", name: "Matrix Campus B" },
    ],
    select: { id: true, code: true },
  });
  campusA = campuses.find(({ code }) => code === "MATRIX-A")!.id;
  campusB = campuses.find(({ code }) => code === "MATRIX-B")!.id;

  roleNames.forEach((role, index) => keyByRole.set(role, `r${index}`));

  // A test-only standard role proves non-leadership accounts only ever see
  // their own audit history.
  const standardRole = await prisma.role.create({
    data: {
      name: "Standard Member",
      description: "Test-only standard membership role.",
      isGlobal: false,
      permissions: {
        create: {
          permission: {
            connectOrCreate: {
              where: { key: "dashboard:read" },
              create: { key: "dashboard:read", description: "View dashboard." },
            },
          },
        },
      },
    },
    select: { id: true },
  });
  void standardRole;

  for (const role of roleNames) {
    await createMatrixUser({
      key: roleUserKey(role),
      username: `matrix.${roleUserKey(role)}`,
      fullName: role,
      roleName: role,
    });
  }

  const standardAuthor = await createMatrixUser({
    key: "standardAuthor",
    username: "matrix.standard.author",
    fullName: "Standard Author",
    roleName: "Standard Member",
  });
  standardAuthorId = standardAuthor.id;
  const standardViewer = await createMatrixUser({
    key: "standardViewer",
    username: "matrix.standard.viewer",
    fullName: "Standard Viewer",
    roleName: "Standard Member",
  });
  standardViewerId = standardViewer.id;

  // Non-global roles receive campus A. The President's Representative instead
  // receives a time-limited delegation (the only mechanism that grants scope).
  const scopedRoles: RoleName[] = [
    "Secretary",
    "President's Representative",
    "Peace Values Education",
    "Women Affairs",
    "Media and Communication",
    "Rapid Response and Early Warning",
    "Command Post",
    "Campus Police",
    "President's Office Staff",
  ];
  for (const role of scopedRoles) {
    await prisma.userCampus.create({
      data: { userId: ids.get(keyForRole(role))!, campusId: campusA, isPrimary: true },
    });
  }
  await prisma.delegation.create({
    data: {
      grantorId: ids.get(keyForRole("Peace Forum President"))!,
      delegateId: ids.get(keyForRole("President's Representative"))!,
      campusId: campusA,
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 86_400_000),
    },
  });

  await prisma.user.update({
    where: { id: ids.get(keyForRole("Peace Values Education"))! },
    data: {
      email: "matrix.private@test.local",
      phoneNumber: "+251911000000",
      profilePhoto: Buffer.from("matrix-photo"),
      profilePhotoMimeType: "image/png",
      profilePhotoUpdatedAt: new Date(),
    },
  });

  const students = await prisma.student.createManyAndReturn({
    data: [
      {
        studentId: "MATRIX-A-STUDENT", fullName: "Matrix Student A", sex: "FEMALE",
        phoneNumber: "0900000001", department: "Law", program: "LLB", batch: "2026",
        academicYear: "2026/2027", yearOfStudy: 1, block: "A", dormitory: "Dorm A",
        room: "1", campusId: campusA,
      },
      {
        studentId: "MATRIX-B-STUDENT", fullName: "Matrix Student B", sex: "MALE",
        phoneNumber: "0900000002", department: "Law", program: "LLB", batch: "2026",
        academicYear: "2026/2027", yearOfStudy: 1, block: "B", dormitory: "Dorm B",
        room: "2", campusId: campusB,
      },
    ],
    select: { id: true, studentId: true },
  });
  studentAId = students.find(({ studentId }) => studentId === "MATRIX-A-STUDENT")!.id;
  studentBId = students.find(({ studentId }) => studentId === "MATRIX-B-STUDENT")!.id;

  const casePayload = (studentId: string) => ({
    studentId,
    caseType: "Conduct",
    description: "Matrix authorization case.",
    incidentDate: new Date().toISOString(),
    location: "Matrix Hall",
  });
  const pfp = cookies.get(keyForRole("Peace Forum President"))!;
  const createdA = await api(pfp, "/api/cases", { method: "POST", body: casePayload("MATRIX-A-STUDENT") });
  assert.equal(createdA.status, 201);
  caseAId = createdA.body.case.id;
  const createdB = await api(pfp, "/api/cases", { method: "POST", body: casePayload("MATRIX-B-STUDENT") });
  assert.equal(createdB.status, 201);
  caseBId = createdB.body.case.id;

  await prisma.publicReport.createMany({
    data: [
      {
        referenceNumber: "MATRIX-REPORT-A", studentId: "MATRIX-A-STUDENT",
        fullName: "Matrix Report A", campusId: campusA,
        problemDescription: "Campus A report",
      },
      {
        referenceNumber: "MATRIX-REPORT-B", studentId: "MATRIX-B-STUDENT",
        fullName: "Matrix Report B", campusId: campusB,
        problemDescription: "Campus B report",
      },
    ],
  });

  // Explicit audit rows with known actors/scopes for the visibility matrix.
  const audit = async (key: string, actorId: string, action: string, entityType: string) => {
    const row = await prisma.auditLog.create({
      data: { actorId, action, entityType, detail: { marker: action } },
      select: { id: true },
    });
    explicitAuditIds[key] = row.id;
  };
  await audit("saPrivate", ids.get(SA_KEY)!, "USER_PASSWORD_RESET", "User");
  await audit("saPublic", ids.get(SA_KEY)!, "EXPORT_RUN", "Report");
  await audit("university", ids.get(keyForRole("University President"))!, "INFORMATION_REVIEWED", "InformationSubmission");
  await audit("pf", ids.get(keyForRole("Peace Forum President"))!, "INFORMATION_SUBMITTED", "InformationSubmission");
  await audit("standard", standardAuthorId, "INFORMATION_SUBMITTED", "InformationSubmission");
});

after(async () => {
  server.close();
  await prisma.$disconnect();
});

test("seeded role permission graph matches the Phase 2 authorization contract", async () => {
  for (const role of roleNames) {
    const record = await prisma.role.findUniqueOrThrow({
      where: { name: role },
      select: {
        isGlobal: true,
        permissions: { select: { permission: { select: { key: true } } } },
      },
    });
    const actual = record.permissions
      .map(({ permission }) => permission.key)
      .sort();
    assert.deepEqual(actual, [...expectedRolePermissions[role]].sort(), `${role} permissions`);
    const global = [
      "Peace Forum President", "Peace Forum Vice President", "University President",
      "University Vice President", "President's Office Chairman",
    ].includes(role);
    assert.equal(record.isGlobal, global, `${role} global scope`);
  }
  // Contact permission is explicitly granted, never implicit.
  for (const role of roleNames) {
    const expected = role === "University President" || role === "President's Office Chairman";
    assert.equal(
      expectedRolePermissions[role].includes("profile:contact:read"),
      expected,
      `${role} contact permission`,
    );
  }
});

test("unauthenticated requests are rejected on every protected API", async () => {
  const paths = [
    "/api/profile", "/api/students", "/api/cases", "/api/information",
    "/api/messages", "/api/messaging/conversations", "/api/notifications",
    "/api/reports", "/api/reports/analytics", "/api/users", "/api/user-directory",
    "/api/custom-fields", "/api/audit-logs", "/api/role-does-not-exist",
  ];
  for (const path of paths) {
    if (path === "/api/role-does-not-exist") continue;
    const response = await api("", path);
    assert.equal(response.status, 401, `${path} unauthenticated`);
  }
});

test("pending, suspended, rejected, and locked accounts cannot authenticate", async () => {
  for (const [status, username] of [
    ["PENDING_AUTHORIZATION", "matrix.status.pending"],
    ["SUSPENDED", "matrix.status.suspended"],
    ["REJECTED", "matrix.status.rejected"],
    ["LOCKED", "matrix.status.locked"],
  ] as const) {
    const user = await createFixtureUser({
      fullName: status, username, roleName: "Peace Values Education", password: "Temp1234",
    });
    await prisma.user.update({ where: { id: user.id }, data: { status } });
    const result = await login(username);
    assert.equal(result.status, 401, `${status} login must be rejected`);
  }
});

test("per-role protected API access is backend enforced", async () => {
  const has = (key: string, permission: string) => permissionsFor(key).has(permission);
  const endpoints: Array<{ path: string; allow: (key: string, role: RoleName) => boolean }> = [
    { path: "/api/profile", allow: () => true },
    { path: "/api/students", allow: (key) => has(key, "student:read") },
    { path: "/api/cases", allow: (key) => has(key, "case:read") },
    {
      path: "/api/information",
      allow: (key) => has(key, "information:read") || has(key, "information:submit"),
    },
    { path: "/api/messages", allow: (key) => has(key, "messages:read") },
    { path: "/api/messaging/conversations", allow: (key) => has(key, "messages:read") },
    { path: "/api/notifications", allow: (key) => has(key, "notifications:read") },
    { path: "/api/reports", allow: (key) => has(key, "reports:read") },
    {
      path: "/api/reports/analytics",
      allow: (key) => has(key, "reports:read") || has(key, "reports:manage"),
    },
    {
      path: "/api/users",
      allow: (key, role) =>
        (role === "System Administrator" ||
          role === "Peace Forum President" ||
          role === "University President") &&
        has(key, "users:manage"),
    },
    {
      path: "/api/user-directory",
      allow: (key, role) =>
        [
          "System Administrator",
          "Peace Forum President",
          "University President",
          "Peace Forum Vice President",
          "Secretary",
          "President's Office Chairman",
          "University Vice President",
        ].includes(role) && has(key, "users:read"),
    },
    { path: "/api/custom-fields", allow: (key) => has(key, "customfields:manage") },
    { path: "/api/audit-logs", allow: () => true },
  ];

  for (const role of roleNames) {
    const key = keyForRole(role);
    const cookie = cookies.get(key)!;
    for (const endpoint of endpoints) {
      const response = await api(cookie, endpoint.path);
      const expected = endpoint.allow(key, role) ? 200 : 403;
      assert.equal(
        response.status,
        expected,
        `${role} GET ${endpoint.path} expected ${expected}, got ${response.status}`,
      );
    }
  }
});

test("student records are filtered to authorized campuses; cross-campus access is denied", async () => {
  const scoped = [
    "Secretary",
    "President's Representative",
    "Peace Values Education",
    "Women Affairs",
    "Media and Communication",
    "Rapid Response and Early Warning",
    "Command Post",
    "Campus Police",
  ] as RoleName[];
  const global = [
    "Peace Forum President", "Peace Forum Vice President", "University President",
  ] as RoleName[];

  for (const role of scoped) {
    const cookie = cookies.get(keyForRole(role))!;
    const list = await api(cookie, "/api/students?pageSize=50");
    assert.equal(list.status, 200, role);
    const idsSeen = (list.body.students as Array<{ id: string }>).map(({ id }) => id);
    assert.ok(idsSeen.includes(studentAId), `${role} sees campus A`);
    assert.ok(!idsSeen.includes(studentBId), `${role} must not see campus B`);
    assert.equal((await api(cookie, `/api/students/${studentAId}`)).status, 200, role);
    assert.equal((await api(cookie, `/api/students/${studentBId}`)).status, 404, `${role} cross-campus`);
    const exportResponse = await api(cookie, "/api/students/export?format=csv");
    assert.equal(exportResponse.status, 200, `${role} campus-scoped export allowed`);
  }
  for (const role of global) {
    const cookie = cookies.get(keyForRole(role))!;
    const list = await api(cookie, "/api/students?pageSize=50");
    assert.equal(list.status, 200, role);
    const idsSeen = (list.body.students as Array<{ id: string }>).map(({ id }) => id);
    assert.ok(idsSeen.includes(studentAId) && idsSeen.includes(studentBId), `${role} sees both campuses`);
  }
  // Every role without student:read is denied, including System Administrator.
  for (const role of roleNames) {
    if (expectedRolePermissions[role].includes("student:read")) continue;
    assert.equal(
      (await api(cookies.get(keyForRole(role))!, "/api/students")).status,
      403,
      `${role} must not read students`,
    );
  }
});

test("case registration is allowed to every approved PF executive and denied elsewhere", async () => {
  const managers = roleNames.filter((role) =>
    expectedRolePermissions[role].includes("case:manage"),
  );
  const denied = roleNames.filter((role) => !expectedRolePermissions[role].includes("case:manage"));
  const payload = {
    studentId: "MATRIX-A-STUDENT",
    caseType: "Conduct",
    description: "Case registered by the authorization matrix.",
    incidentDate: new Date().toISOString(),
    location: "Matrix Hall",
  };

  for (const role of managers) {
    const cookie = cookies.get(keyForRole(role))!;
    const created = await api(cookie, "/api/cases", { method: "POST", body: payload });
    assert.equal(created.status, 201, `${role} case creation: ${JSON.stringify(created.body)}`);
    const options = await api(cookie, "/api/cases/options");
    assert.equal(options.status, 200, `${role} case options`);
    const investigators = await api(cookie, "/api/cases/investigator-lookup?query=matrix");
    assert.equal(investigators.status, 200, `${role} investigator lookup`);
    const lookup = await api(cookie, "/api/cases/student-lookup?query=MATRIX");
    assert.equal(lookup.status, 200, `${role} case student lookup`);
    const campusB = await api(cookie, "/api/cases", {
      method: "POST",
      body: { ...payload, studentId: "MATRIX-B-STUDENT" },
    });
    if (role === "Peace Forum President" || role === "Peace Forum Vice President") {
      assert.equal(campusB.status, 201, `${role} is global and may register campus B`);
    } else {
      assert.equal(campusB.status, 404, `${role} must not resolve campus B students`);
    }
  }
  for (const role of denied) {
    const response = await api(cookies.get(keyForRole(role))!, "/api/cases", {
      method: "POST",
      body: payload,
    });
    assert.equal(response.status, 403, `${role} case creation denied, got ${response.status}`);
    assert.equal(
      (await api(cookies.get(keyForRole(role))!, "/api/cases/options")).status,
      403,
      `${role} case options denied`,
    );
  }
  // Suspended accounts cannot register even if their role normally permits it.
  const suspended = await createFixtureUser({
    fullName: "Suspended Secretary", username: "matrix.suspended.case",
    roleName: "Secretary", password: "Temp1234",
  });
  await prisma.userCampus.create({
    data: { userId: suspended.id, campusId: campusA, isPrimary: true },
  });
  const suspendedLogin = await login("matrix.suspended.case");
  assert.equal(suspendedLogin.status, 200);
  await prisma.user.update({ where: { id: suspended.id }, data: { status: "SUSPENDED" } });
  assert.equal(
    (await api(suspendedLogin.cookie, "/api/cases", { method: "POST", body: payload })).status,
    401,
  );
});

test("case records are campus scoped and inaccessible outside scope", async () => {
  for (const role of roleNames) {
    const cookie = cookies.get(keyForRole(role))!;
    const list = await api(cookie, "/api/cases?pageSize=100");
    if (!expectedRolePermissions[role].includes("case:read")) {
      assert.equal(list.status, 403, `${role} case list denied`);
      continue;
    }
    assert.equal(list.status, 200, `${role} case list`);
    const seen = (list.body.cases as Array<{ id: string; student: { studentId: string } }>).map(({ id }) => id);
    if (role === "University President") {
      assert.equal(seen.length, 0, "University President must not see unforwarded cases");
      continue;
    }
    assert.ok(seen.includes(caseAId), `${role} sees campus A case`);
    const global = [
      "Peace Forum President", "Peace Forum Vice President",
    ].includes(role);
    if (!global) {
      assert.ok(!seen.includes(caseBId), `${role} must not see campus B case`);
      assert.equal((await api(cookie, `/api/cases/${caseBId}`)).status, 404, `${role} cross-campus case`);
    } else {
      assert.ok(seen.includes(caseBId), `${role} sees campus B case`);
    }
    assert.equal((await api(cookie, `/api/cases/${caseAId}`)).status, 200, `${role} detail`);
  }
});

test("information flow: submit/read/review capabilities, own-only visibility, campus enforcement", async () => {
  const submit = (campusId: string, title: string) => ({
    title, content: "Matrix information submission.", category: "Student concern",
    priority: "NORMAL", campusId,
  });

  const submitters = roleNames.filter((role) =>
    expectedRolePermissions[role].includes("information:submit"),
  );
  const nonSubmitters = roleNames.filter((role) =>
    !expectedRolePermissions[role].includes("information:submit"),
  );

  for (const role of submitters) {
    const cookie = cookies.get(keyForRole(role))!;
    const created = await api(cookie, "/api/information", {
      method: "POST",
      body: submit(campusA, `${role} submission`),
    });
    assert.equal(created.status, 201, `${role} submit: ${JSON.stringify(created.body)}`);
    const outOfScope = await api(cookie, "/api/information", {
      method: "POST",
      body: submit(campusB, `${role} out of scope`),
    });
    if (!["Peace Forum President"].includes(role)) {
      assert.equal(outOfScope.status, 403, `${role} must not submit to campus B`);
    }
  }
  for (const role of nonSubmitters) {
    assert.equal(
      (await api(cookies.get(keyForRole(role))!, "/api/information", {
        method: "POST",
        body: submit(campusA, `${role} forbidden`),
      })).status,
      403,
      `${role} submit denied`,
    );
  }

  // PF roles see submissions in scope; University leadership must not see
  // unforwarded internal Peace Forum information.
  for (const role of roleNames) {
    const cookie = cookies.get(keyForRole(role))!;
    const options = await api(cookie, "/api/information/options");
    if (
      !expectedRolePermissions[role].includes("information:read") &&
      !expectedRolePermissions[role].includes("information:submit")
    ) {
      assert.equal(options.status, 403, `${role} options denied`);
      continue;
    }
    assert.equal(options.status, 200, `${role} options`);
    const list = await api(cookie, "/api/information?pageSize=100");
    assert.equal(list.status, 200, `${role} list`);
    const items = list.body.items as Array<{ createdById: string; id: string }>;
    if (
      role === "University President" ||
      role === "University Vice President" ||
      role === "President's Office Chairman"
    ) {
      assert.equal(items.length, 0, `${role} must not see unforwarded information`);
    } else {
      assert.ok(items.length >= 1, `${role} sees Peace Forum information in scope`);
    }
  }

  // Only the reviewer may decide; everyone else is denied before data access.
  const pending = await prisma.informationSubmission.findFirstOrThrow({
    where: { title: { contains: "Peace Forum President submission" } },
    select: { id: true },
  });
  for (const role of roleNames) {
    if (expectedRolePermissions[role].includes("information:review")) continue;
    assert.equal(
      (await api(cookies.get(keyForRole(role))!, `/api/information/${pending.id}/review`, {
        method: "POST",
        body: { decision: "APPROVED", note: "matrix" },
      })).status,
      403,
      `${role} review denied`,
    );
  }
  assert.equal(
    (await api(cookies.get(keyForRole("Peace Forum President"))!, `/api/information/${pending.id}/review`, {
      method: "POST",
      body: { decision: "APPROVED", note: "matrix approval" },
    })).status,
    200,
  );
});

test("messages: send permission, recipient isolation, and approval authority", async () => {
  const pfpKey = keyForRole("Peace Forum President");
  const secretaryKey = keyForRole("Secretary");
  const messageBody = { subject: "Matrix", body: "Authorization matrix message." };
  const senders = roleNames.filter((role) =>
    expectedRolePermissions[role].includes("messages:send"),
  );
  for (const role of roleNames) {
    const key = keyForRole(role);
    // Recipients must hold messages:read, so pick a permitted recipient that
    // is never the sender itself.
    const recipientId = key === pfpKey ? ids.get(secretaryKey)! : ids.get(pfpKey)!;
    const response = await api(cookies.get(key)!, "/api/messages", {
      method: "POST",
      body: { ...messageBody, recipientId },
    });
    const expected = senders.includes(role) ? 201 : 403;
    assert.equal(response.status, expected, `${role} message send`);
  }

  // A message between two accounts is invisible to a third account.
  const secretary = cookies.get(secretaryKey)!;
  const pfpId = ids.get(pfpKey)!;
  const sent = await api(secretary, "/api/messages", {
    method: "POST",
    body: { ...messageBody, recipientId: pfpId },
  });
  assert.equal(sent.status, 201);
  const messageId = sent.body.id as string;
  assert.equal(
    (await api(cookies.get(keyForRole("Peace Forum President"))!, `/api/messages/${messageId}`)).status,
    200,
  );
  assert.equal(
    (await api(cookies.get(keyForRole("Women Affairs"))!, `/api/messages/${messageId}`)).status,
    404,
  );

  // Broadcast approval is limited to messages:approve.
  for (const role of roleNames) {
    const expected = expectedRolePermissions[role].includes("messages:approve") ? 200 : 403;
    assert.equal(
      (await api(cookies.get(keyForRole(role))!, "/api/messaging/approvals")).status,
      expected,
      `${role} message approvals`,
    );
  }
});

test("reports and analytics are campus scoped, status changes are authorized, and access is audited", async () => {
  const reportA = await prisma.publicReport.findUniqueOrThrow({
    where: { referenceNumber: "MATRIX-REPORT-A" }, select: { id: true },
  });
  const reportB = await prisma.publicReport.findUniqueOrThrow({
    where: { referenceNumber: "MATRIX-REPORT-B" }, select: { id: true },
  });

  for (const role of roleNames) {
    const cookie = cookies.get(keyForRole(role))!;
    const list = await api(cookie, "/api/reports?pageSize=100");
    if (!expectedRolePermissions[role].includes("reports:read")) {
      assert.equal(list.status, 403, `${role} report list denied`);
    } else {
      assert.equal(list.status, 200, `${role} report list`);
      const idsSeen = (list.body.reports as Array<{ id: string }>).map(({ id }) => id);
      assert.ok(idsSeen.includes(reportA.id), `${role} sees campus A report`);
      if (role === "Secretary") {
        assert.ok(!idsSeen.includes(reportB.id), "campus-scoped Secretary must not see campus B report");
        assert.equal((await api(cookie, `/api/reports/${reportB.id}`)).status, 403);
        assert.equal(
          (await api(cookie, `/api/reports/${reportB.id}/status`, {
            method: "PATCH", body: { status: "RESOLVED" },
          })).status,
          403,
        );
      } else {
        assert.ok(idsSeen.includes(reportB.id), `${role} sees both reports`);
      }
      assert.equal((await api(cookie, `/api/reports/${reportA.id}`)).status, 200, `${role} report detail`);
    }

    const analytics = await api(cookie, "/api/reports/analytics");
    const canAnalytics =
      expectedRolePermissions[role].includes("reports:read") ||
      expectedRolePermissions[role].includes("reports:manage");
    assert.equal(analytics.status, canAnalytics ? 200 : 403, `${role} analytics`);
  }

  const manager = cookies.get(keyForRole("Peace Forum President"))!;
  assert.equal(
    (await api(manager, `/api/reports/${reportA.id}/status`, {
      method: "PATCH", body: { status: "RESOLVED" },
    })).status,
    200,
  );
  const statusAudit = await prisma.auditLog.findFirstOrThrow({
    where: { action: "REPORT_STATUS_CHANGED", entityId: reportA.id },
    orderBy: { createdAt: "desc" },
  });
  assert.deepEqual(statusAudit.detail, { previousStatus: "PENDING", newStatus: "RESOLVED" });
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "REPORTS_ACCESSED" } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "REPORT_VIEWED", entityId: reportA.id } }));
});

test("profile visibility follows the record matrix and private contact/permissions are backend gated", async () => {
  const pveId = ids.get(keyForRole("Peace Values Education"))!;
  const saId = ids.get(SA_KEY)!;
  const upId = ids.get(keyForRole("University President"))!;
  const secId = ids.get(keyForRole("Secretary"))!;

  const view = (viewer: string, target: string) => api(cookies.get(viewer)!, `/api/profile/${target}`);

  // University President and Chairman: all non-System-Administrator records and
  // their explicitly granted private contact details.
  for (const viewer of [keyForRole("University President"), keyForRole("President's Office Chairman")]) {
    const response = await view(viewer, pveId);
    assert.equal(response.status, 200, `${viewer} views PVE`);
    assert.equal(response.body.profile.email, "matrix.private@test.local");
    assert.equal(response.body.profile.phoneNumber, "+251911000000");
    assert.equal((await view(viewer, saId)).status, 403, `${viewer} must not view System Administrator`);
  }

  // PF President: PF executive records only, without private contact.
  const pfpCookie = cookies.get(keyForRole("Peace Forum President"))!;
  const pfView = await view(keyForRole("Peace Forum President"), pveId);
  assert.equal(pfView.status, 200);
  assert.equal(pfView.body.profile.email, null);
  assert.equal(pfView.body.profile.phoneNumber, null);
  assert.equal((await view(keyForRole("Peace Forum President"), upId)).status, 403);
  assert.equal((await view(keyForRole("Peace Forum President"), saId)).status, 403);

  // Everyone else: own record only.
  for (const role of roleNames) {
    if (
      role === "System Administrator" || role === "University President" ||
      role === "President's Office Chairman" || role === "Peace Forum President"
    ) continue;
    const response = await view(keyForRole(role), pveId);
    if (role === "Peace Values Education") {
      // The target account always sees its own private contact details.
      assert.equal(response.status, 200, "own record");
      assert.equal(response.body.profile.email, "matrix.private@test.local");
    } else {
      assert.equal(response.status, 403, `${role} cross-profile denied`);
    }
  }
  const own = await view(keyForRole("Secretary"), secId);
  assert.equal(own.status, 200);
  assert.ok(own.body.profile.email);

  // Authorized images follow the same record rule and record access.
  const chair = cookies.get(keyForRole("President's Office Chairman"))!;
  const photo = await fetch(`${baseUrl}/api/profile/photo/${pveId}`, { headers: { cookie: chair } });
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get("content-type"), "image/png");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "PROFILE_PHOTO_VIEWED", entityId: pveId } }));
  assert.equal(
    (await fetch(`${baseUrl}/api/profile/photo/${pveId}`, {
      headers: { cookie: cookies.get(keyForRole("Secretary"))! },
    })).status,
    403,
  );

  // Directory is backend filtered, never client filtered.
  const chairDirectory = await api(chair, "/api/profile/directory");
  assert.equal(chairDirectory.status, 200);
  const chairIds = (chairDirectory.body.profiles as Array<{ id: string }>).map(({ id }) => id);
  assert.ok(chairIds.includes(pveId));
  assert.ok(!chairIds.includes(saId));
  const memberDirectory = await api(cookies.get(keyForRole("Women Affairs"))!, "/api/profile/directory");
  assert.deepEqual(memberDirectory.body.profiles, []);

  // Every account can update its own permitted fields and image only.
  const update = await api(pfpCookie, "/api/profile", {
    method: "PATCH",
    body: { fullName: "Peace Forum President Updated" },
  });
  assert.equal(update.status, 200);
  assert.equal(update.body.profile.fullName, "Peace Forum President Updated");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "PROFILE_UPDATED", actorId: ids.get(keyForRole("Peace Forum President"))! } }));
  const upload = await api(pfpCookie, "/api/profile/photo", {
    method: "PUT",
    body: { mimeType: "image/png", contentBase64: Buffer.from("matrix-upload").toString("base64") },
  });
  assert.equal(upload.status, 200);
  const remove = await api(pfpCookie, "/api/profile/photo", { method: "DELETE" });
  assert.equal(remove.status, 200);
});

test("audit history visibility is backend scoped; System-Administrator private rows never leak", async () => {
  const list = (key: string, query = "") => api(cookies.get(key)!, `/api/audit-logs${query}`);
  const idsFor = (body: {
    logs?: Array<{ id: string; actorId: string | null; scope: string; action: string }>;
  }) => (body.logs ?? []).map(({ id }) => id);

  const sa = idsFor((await list(SA_KEY)).body);
  for (const key of ["saPrivate", "saPublic", "university", "pf", "standard"]) {
    assert.ok(sa.includes(explicitAuditIds[key]), `System Administrator sees ${key}`);
  }

  const chair = idsFor((await list(keyForRole("President's Office Chairman"))).body);
  assert.ok(!chair.includes(explicitAuditIds.saPrivate), "Chairman must not see System-Administrator private rows");
  for (const key of ["saPublic", "university", "pf", "standard"]) {
    assert.ok(chair.includes(explicitAuditIds[key]), `Chairman sees ${key}`);
  }

  for (const role of ["University President", "University Vice President"] as RoleName[]) {
    const seen = idsFor((await list(keyForRole(role))).body);
    assert.ok(!seen.includes(explicitAuditIds.saPrivate), `${role} must not see SA private`);
    assert.ok(!seen.includes(explicitAuditIds.saPublic), `${role} must not see unowned System-Administrator scope rows`);
    assert.ok(seen.includes(explicitAuditIds.university), `${role} sees institutional rows`);
    assert.ok(seen.includes(explicitAuditIds.pf), `${role} sees authorized PF leadership rows`);
    assert.ok(!seen.includes(explicitAuditIds.standard), `${role} must not see standard-member rows`);
  }

  const pfp = idsFor((await list(keyForRole("Peace Forum President"))).body);
  assert.ok(pfp.includes(explicitAuditIds.pf));
  assert.ok(!pfp.includes(explicitAuditIds.university));
  assert.ok(!pfp.includes(explicitAuditIds.standard));
  assert.ok(!pfp.includes(explicitAuditIds.saPrivate));

  const pve = idsFor((await list(keyForRole("Peace Values Education"))).body);
  assert.ok(!pve.includes(explicitAuditIds.standard), "other PF executives do not see a peer's history");
  assert.ok(!pve.includes(explicitAuditIds.university));
  assert.ok(!pve.includes(explicitAuditIds.saPrivate));

  const standardViewer = await list("standardViewer");
  assert.equal(standardViewer.status, 200);
  const standardRows = standardViewer.body.logs as Array<{ id: string; actorId: string }>;
  assert.ok(standardRows.every(({ actorId }) => actorId === standardViewerId), "standard accounts see only their own rows");
  assert.ok(!standardRows.some(({ id }) => id === explicitAuditIds.standard), "standard accounts see only their own history");
  const standardAuthorRows = (await list("standardAuthor")).body.logs as Array<{ id: string }>;
  assert.ok(standardAuthorRows.some(({ id }) => id === explicitAuditIds.standard));

  // Access to audit history is itself recorded, including sensitive access.
  const chairAccess = await list(keyForRole("President's Office Chairman"), "?category=SENSITIVE");
  assert.equal(chairAccess.status, 200);
  assert.ok(await prisma.auditLog.findFirst({
    where: { action: "SENSITIVE_AUDIT_LOGS_ACCESSED", actorId: ids.get(keyForRole("President's Office Chairman"))! },
  }));
  assert.ok(await prisma.auditLog.findFirst({
    where: { action: "AUDIT_LOGS_ACCESSED", actorId: standardAuthorId },
  }));
});

test("retention policy and archive endpoint are restricted and never delete logs", async () => {
  for (const role of roleNames) {
    const cookie = cookies.get(keyForRole(role))!;
    const retention = await api(cookie, "/api/audit-logs/retention");
    assert.equal(retention.status, 200, `${role} retention metadata`);
    assert.equal(retention.body.retentionMonths, 12);
    assert.equal(retention.body.automaticDeletion, false);
    assert.equal(retention.body.immutable, true);
    const archive = await api(cookie, "/api/audit-logs/archive", { method: "POST" });
    const allowed = ["System Administrator", "President's Office Chairman"].includes(role);
    assert.equal(archive.status, allowed ? 200 : 403, `${role} archive endpoint`);
    if (allowed) assert.equal(archive.body.deleted, false);
  }
  const totalBefore = await prisma.auditLog.count();
  assert.ok(totalBefore > 0);
  await api(cookies.get(SA_KEY)!, "/api/audit-logs/archive", { method: "POST" });
  assert.ok((await prisma.auditLog.count()) >= totalBefore, "archiving must never delete immutable logs");
});

test("exports are permission gated and recorded in the audit trail", async () => {
  // Account exports stay with the account managers.
  for (const role of roleNames) {
    const cookie = cookies.get(keyForRole(role))!;
    const manager =
      role === "System Administrator" ||
      role === "Peace Forum President" ||
      role === "University President";
    assert.equal(
      (await api(cookie, "/api/users/export?format=csv")).status,
      manager ? 200 : 403,
      `${role} account export`,
    );
  }
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "USERS_EXPORTED" } }));

  // Student exports require student:read and are campus scoped.
  for (const role of roleNames) {
    const cookie = cookies.get(keyForRole(role))!;
    const allowed = expectedRolePermissions[role].includes("student:read");
    assert.equal(
      (await api(cookie, "/api/students/export?format=csv")).status,
      allowed ? 200 : 403,
      `${role} student export`,
    );
  }
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "STUDENTS_EXPORTED" } }));

  // Analytics exports require reports:read or reports:manage.
  for (const role of roleNames) {
    const cookie = cookies.get(keyForRole(role))!;
    const allowed =
      expectedRolePermissions[role].includes("reports:read") ||
      expectedRolePermissions[role].includes("reports:manage");
    assert.equal(
      (await api(cookie, "/api/reports/analytics/export?format=csv")).status,
      allowed ? 200 : 403,
      `${role} analytics export`,
    );
  }
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "REPORTS_EXPORTED" } }));
});

test("permission changes are role-authorized, additive, reasoned, and audited with history", async () => {
  // Covered end-to-end here so the matrix also proves the permission-event
  // source that feeds the audit trail.
  const chair = cookies.get(keyForRole("President's Office Chairman"))!;
  const pfp = cookies.get(keyForRole("Peace Forum President"))!;
  const role = await prisma.role.create({
    data: { name: "Matrix Permission Target", description: "matrix", isGlobal: false },
    select: { id: true },
  });
  const permission = await prisma.permission.findFirstOrThrow({
    where: { key: "case:read" }, select: { id: true },
  });
  const existing = await prisma.permission.findFirstOrThrow({
    where: { key: "dashboard:read" }, select: { id: true },
  });
  await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: existing.id } });

  assert.equal(
    (await api(pfp, `/api/roles/${role.id}/permissions`, {
      method: "PATCH",
      body: { addPermissionIds: [permission.id], reason: "matrix denial" },
    })).status,
    403,
  );
  const applied = await api(chair, `/api/roles/${role.id}/permissions`, {
    method: "PATCH",
    body: {
      addPermissionIds: [permission.id],
      removePermissionIds: [existing.id],
      reason: "Matrix authorization adjustment",
    },
  });
  assert.equal(applied.status, 200);
  const assigned = await prisma.rolePermission.findMany({
    where: { roleId: role.id }, select: { permissionId: true },
  });
  assert.deepEqual(assigned.map(({ permissionId }) => permissionId), [permission.id]);
  const audit = await prisma.auditLog.findFirstOrThrow({
    where: { action: "ROLE_PERMISSIONS_CHANGED", entityId: role.id },
  });
  const detail = audit.detail as Record<string, unknown>;
  assert.deepEqual(detail.addedPermissionIds, [permission.id]);
  assert.deepEqual(detail.removedPermissionIds, [existing.id]);
  assert.equal(detail.reason, "Matrix authorization adjustment");
  assert.ok(detail.previousPermissionIds);
  assert.ok(detail.newPermissionIds);
});

test("government and account-management actions remain backend enforced (no page-only security)", async () => {
  // Forged requests without the exact permission fail even if a UI would hide
  // the action; role changes stay with the two Phase 1 authorizers.
  for (const role of roleNames) {
    const cookie = cookies.get(keyForRole(role))!;
    const canApprove = expectedRolePermissions[role].includes("users:approve");
    const pending = await api(cookie, "/api/account-requests/pending");
    if (!canApprove) {
      assert.ok([403, 404].includes(pending.status), `${role} pending approvals denied`);
    }
    const roleChange = await api(cookie, `/api/users/${ids.get(SA_KEY)!}/role`, {
      method: "PATCH",
      body: { roleId: await prisma.role.findFirstOrThrow({ where: { name: "Peace Values Education" }, select: { id: true } }).then(({ id }) => id), reason: "forged" },
    });
    const authorizer = role === "University President" || role === "President's Office Chairman";
    assert.equal(roleChange.status, authorizer ? 400 : 403, `${role} role change guard`);
  }
});

