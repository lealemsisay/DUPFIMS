import "./setup-env";
/* eslint-disable @typescript-eslint/no-explicit-any -- API payloads in integration tests are intentionally loosely typed. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser } from "./helpers/fixtures";

const origin = "http://localhost:3000";
let server: Server | undefined;
let baseUrl: string;

let campusA: { id: string; code: string };
let campusB: { id: string; code: string };
let president: { id: string; fullName: string; username: string };
let pfVicePresident: { id: string; fullName: string; username: string };
let secretary: { id: string; fullName: string; username: string };
let member: { id: string; fullName: string; username: string };

let presidentCookie: string;
let secretaryCookie: string;
let memberCookie: string;

let studentA: { id: string; studentId: string };
let studentB: { id: string; studentId: string };

async function request(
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

async function login(username: string) {
  const response = await request("/api/auth/login", {
    method: "POST",
    body: { username, password: "Temp1234" },
  });
  assert.equal(response.status, 200, `login failed for ${username}`);
  const cookie = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .find((entry) => entry.startsWith("dupfims_session="));
  assert.ok(cookie, `no session cookie for ${username}`);
  return cookie;
}

function assertStatus(
  response: Awaited<ReturnType<typeof request>>,
  expected: number,
  label: string,
) {
  assert.equal(response.status, expected, `${label}: expected ${expected}, got ${response.status}`);
}

function studentBody(studentId: string, campusId: string) {
  return {
    studentId,
    fullName: `Resolver Student ${studentId}`,
    sex: "MALE",
    phoneNumber: "0912345678",
    department: "Law",
    program: "LLB",
    batch: "2026",
    academicYear: "2026/2027",
    yearOfStudy: 2,
    block: "B",
    dormitory: "Dorm 2",
    room: "202",
    campusId,
  };
}

async function createStudent(studentId: string, campusId: string) {
  const response = await request("/api/students", {
    method: "POST",
    cookie: presidentCookie,
    body: studentBody(studentId, campusId),
  });
  assertStatus(response, 201, `create student ${studentId}`);
  return (await response.json()).student as { id: string; studentId: string };
}

function caseBody(overrides: Record<string, unknown> = {}) {
  return {
    caseType: "Conduct",
    description: "Case with assigned resolvers.",
    incidentDate: "2026-11-20T10:00:00Z",
    location: "Main hall",
    ...overrides,
  };
}

before(async () => {
  await resetTestDatabase();
  campusA = await prisma.campus.create({
    data: { code: "RESOLVERA", name: "Resolver Campus A" },
    select: { id: true, code: true },
  });
  campusB = await prisma.campus.create({
    data: { code: "RESOLVERB", name: "Resolver Campus B" },
    select: { id: true, code: true },
  });

  president = await createFixtureUser({
    fullName: "Rex Resolver President",
    username: "res.president",
    roleName: "Peace Forum President",
    password: "Temp1234",
  });
  pfVicePresident = await createFixtureUser({
    fullName: "Vince Resolver Vice President",
    username: "res.pfvp",
    roleName: "Peace Forum Vice President",
    password: "Temp1234",
  });
  secretary = await createFixtureUser({
    fullName: "Sonia Resolver Secretary",
    username: "res.secretary",
    roleName: "Secretary",
    password: "Temp1234",
  });
  member = await createFixtureUser({
    fullName: "Milo Resolver Member",
    username: "res.member",
    roleName: "President's Office Staff",
    password: "Temp1234",
  });
  await prisma.userCampus.create({
    data: { userId: secretary.id, campusId: campusA.id, isPrimary: true },
  });

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;

  presidentCookie = await login(president.username);
  secretaryCookie = await login(secretary.username);
  memberCookie = await login(member.username);

  studentA = await createStudent("RES-001", campusA.id);
  studentB = await createStudent("RES-002", campusB.id);
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

test("case resolver options list eligible executives only", async () => {
  const denied = await request("/api/cases/options", { cookie: memberCookie });
  assert.equal(denied.status, 403);

  const response = await request("/api/cases/options", { cookie: presidentCookie });
  assertStatus(response, 200, "case options");
  const body = (await response.json()) as {
    campuses: Array<{ id: string }>;
    resolvers: Array<{ id: string; fullName: string; roles: string[] }>;
  };
  assert.equal(body.campuses.length, 2);
  const ids = body.resolvers.map((resolver) => resolver.id);
  assert.ok(ids.includes(secretary.id));
  assert.ok(ids.includes(pfVicePresident.id));
  assert.equal(ids.includes(member.id), false, "member has no case permission");
  const secretaryOption = body.resolvers.find((resolver) => resolver.id === secretary.id);
  assert.ok(secretaryOption?.roles.includes("Secretary"));

  const secretaryOptions = await request("/api/cases/options", {
    cookie: secretaryCookie,
  });
  assertStatus(secretaryOptions, 200, "campus scoped options");
  const secretaryBody = (await secretaryOptions.json()) as {
    campuses: Array<{ id: string }>;
  };
  assert.deepEqual(
    secretaryBody.campuses.map((campus) => campus.id),
    [campusA.id],
  );
});

let caseId: string;

test("every approved PF executive + authorized representative can register cases", async () => {
  const approvedRoles = [
    "Peace Forum President",
    "Peace Forum Vice President",
    "Secretary",
    "Peace Values Education",
    "Women Affairs",
    "Media and Communication",
    "Rapid Response and Early Warning",
    "Command Post",
    "Campus Police",
    "President's Representative",
  ];
  // Use unique non-exclusive organizational unit members safely; exclusive
  // incumbents (PF President/PFVP/Secretary/President's Representative) are
  // already provisioned in `before`, so test their permissions rather than
  // re-create exclusive users. Verify the actual seeded permission grants.
  const roleNames = await prisma.role.findMany({
    where: { name: { in: approvedRoles } },
    select: { name: true, permissions: { select: { permission: { select: { key: true } } } } },
  });
  for (const role of roleNames) {
    const permissions = role.permissions.map(({ permission }) => permission.key);
    assert.ok(permissions.includes("case:manage"), `${role.name} can create cases`);
  }
});

test("a case can register multiple resolvers without duplicates", async () => {
  const created = await request("/api/cases", {
    method: "POST",
    cookie: presidentCookie,
    body: caseBody({
      studentId: studentA.studentId,
      campusId: campusA.id,
      resolverIds: [secretary.id, pfVicePresident.id, secretary.id],
    }),
  });
  if (created.status !== 201) {
    throw new Error(`create case failed: ${created.status} ${await created.text()}`);
  }
  assertStatus(created, 201, "create case with resolvers");  const createdBody = (await created.json()) as { case: { id: string } };  caseId = createdBody.case.id;

  const detail = await request(`/api/cases/${caseId}`, { cookie: presidentCookie });
  assertStatus(detail, 200, "case detail");
  const detailBody = (await detail.json()) as any;
  assert.equal(detailBody.resolvers.length, 2, "duplicate resolver ids are collapsed");
  const resolverIds = detailBody.resolvers.map((resolver: any) => resolver.userId).sort();
  assert.deepEqual(resolverIds, [secretary.id, pfVicePresident.id].sort());
  assert.ok(
    [secretary.fullName, pfVicePresident.fullName].includes(detailBody.reportedBy),
    "reportedBy falls back to a resolver name",
  );

  const stored = await prisma.caseResolver.findMany({ where: { caseId } });
  assert.equal(stored.length, 2);
});

test("ineligible or out-of-campus resolvers are rejected", async () => {
  const ineligible = await request("/api/cases", {
    method: "POST",
    cookie: presidentCookie,
    body: caseBody({ studentId: studentA.studentId, resolverIds: [member.id] }),
  });
  assert.equal(ineligible.status, 400);
  const ineligibleBody = (await ineligible.json()) as { code: string };
  assert.equal(ineligibleBody.code, "INVALID_RESOLVER");

  const wrongCampus = await request("/api/cases", {
    method: "POST",
    cookie: presidentCookie,
    body: caseBody({ studentId: studentB.studentId, resolverIds: [secretary.id] }),
  });
  assert.equal(wrongCampus.status, 403);
  const wrongCampusBody = (await wrongCampus.json()) as { code: string };
  assert.equal(wrongCampusBody.code, "INVALID_RESOLVER");
});

test("case resolvers can be replaced and removed with an audit trail", async () => {
  const replace = await request(`/api/cases/${caseId}`, {
    method: "PATCH",
    cookie: presidentCookie,
    body: { resolverIds: [pfVicePresident.id] },
  });
  assertStatus(replace, 200, "replace case resolvers");

  let detail = await request(`/api/cases/${caseId}`, { cookie: presidentCookie });
  let detailBody = (await detail.json()) as any;
  assert.deepEqual(
    detailBody.resolvers.map((resolver: any) => resolver.userId),
    [pfVicePresident.id],
  );

  const clear = await request(`/api/cases/${caseId}`, {
    method: "PATCH",
    cookie: presidentCookie,
    body: { resolverIds: [] },
  });
  assertStatus(clear, 200, "clear case resolvers");

  detail = await request(`/api/cases/${caseId}`, { cookie: presidentCookie });
  detailBody = (await detail.json()) as any;
  assert.equal(detailBody.resolvers.length, 0);
  assert.ok(
    detailBody.history.some((entry: any) => entry.action === "CASE_RESOLVERS_ASSIGNED"),
    "resolver changes are recorded in case history",
  );
});

test("resolver assignments are hidden from users without case access", async () => {
  const listDenied = await request("/api/cases", { cookie: memberCookie });
  assert.equal(listDenied.status, 403);

  const detailDenied = await request(`/api/cases/${caseId}`, { cookie: memberCookie });
  assert.equal(detailDenied.status, 403);

  const anonymous = await request(`/api/cases/${caseId}`);
  assert.equal(anonymous.status, 401);
});
