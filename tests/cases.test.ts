import "./setup-env";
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
let presidentCookie: string;
let campusCookie: string;
let memberCookie: string;

async function request(path: string, options: {
  method?: string;
  body?: unknown;
  cookie?: string;
  originHeader?: boolean;
} = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.originHeader === false ? {} : { origin }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

async function login(username: string, password = "Temp1234") {
  const response = await request("/api/auth/login", {
    method: "POST",
    body: { username, password },
  });
  assert.equal(response.status, 200, `login failed for ${username}`);
  const cookie = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .find((entry) => entry.startsWith("dupfims_session="));
  assert.ok(cookie, `no session cookie for ${username}`);
  return cookie;
}

function base64(text: string) {
  return Buffer.from(text, "utf8").toString("base64");
}

const caseInput = {
  studentId: "STU-6001",
  caseType: "Conduct",
  description: "Student disrupted lecture and refused to leave.",
  incidentDate: new Date("2026-11-15"),
  location: "Room 302, Building A",
  notes: "Student was argumentative with professor.",
  reportedBy: "Professor Jane Doe",
  reportedByPhone: "555-0123",
  evidence: [],
};

const studentInput = {
  studentId: "STU-2001",
  fullName: "Test Student",
  sex: "FEMALE",
  phoneNumber: "0912345678",
  department: "Engineering",
  program: "Civil Engineering",
  batch: "2026",
  academicYear: "2026/2027",
  yearOfStudy: 1,
  block: "A",
  dormitory: "Dorm 1",
  room: "101",
};

before(async () => {
  await resetTestDatabase();
  campusA = await prisma.campus.create({
    data: { code: "CAMPUSA", name: "Campus A" },
    select: { id: true, code: true },
  });
  campusB = await prisma.campus.create({
    data: { code: "CAMPUSB", name: "Campus B" },
    select: { id: true, code: true },
  });
  const president = await createFixtureUser({
    fullName: "Student President",
    username: "student.president",
    roleName: "Peace Forum President",
    password: "Temp1234",
  });
  const campusOfficer = await createFixtureUser({
    fullName: "Student Secretary",
    username: "student.secretary",
    roleName: "Secretary",
    password: "Temp1234",
  });
  const member = await createFixtureUser({
    fullName: "Student Member",
    username: "student.member",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
  await prisma.userCampus.create({
    data: { userId: campusOfficer.id, campusId: campusA.id, isPrimary: true },
  });

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  presidentCookie = await login(president.username);
  campusCookie = await login(campusOfficer.username);
  memberCookie = await login(member.username);
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

function assertStatus(response: Awaited<ReturnType<typeof request>>, expected: number, label: string) {
  assert.equal(response.status, expected, `${label}: expected ${expected}, got ${response.status}`);
}

test("authorized PF President can create a disciplinary case", async () => {
  // First register a student so the case has a valid student reference
  const create = await request("/api/students", {
    method: "POST",
    cookie: presidentCookie,
    body: { ...studentInput, campusId: campusA.id },
  });
  assertStatus(create, 201, "student creation");

  const created = (await create.json()).student as { id: string; studentId: string };
  // Now create a case for that student
  const createCase = await request("/api/cases", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      studentId: created.studentId,
      caseType: "Conduct",
      description: "Student disrupted lecture and refused to leave.",
      incidentDate: "2026-11-15T10:00:00Z",
      location: "Room 302, Building A",
      notes: "Student was argumentative with professor.",
      reportedBy: "Professor Jane Doe",
      reportedByPhone: "555-0123",
    },
  });
  assertStatus(createCase, 201, "case creation");
  const caseBody = (await createCase.json()) as { case: { id: string; caseNumber: string; status: string; caseType: string; description: string } };
  assert.ok(caseBody.case.caseNumber.startsWith("CASE-"), "caseNumber should start with CASE-");
  assert.equal(caseBody.case.status, "REGISTERED", "new case status should be REGISTERED");
  assert.equal(caseBody.case.caseType, "Conduct", "caseType stored correctly");
  assert.equal(caseBody.case.description, "Student disrupted lecture and refused to leave.", "description stored");

  // List cases – should see the newly created case
  const list = await request("/api/cases?pageSize=10", { cookie: presidentCookie });
  assertStatus(list, 200, "list cases");
  const listBody = (await list.json()) as { total: number; cases: Array<{ id: string; caseNumber: string; status: string }> };
  assert.equal(listBody.total, 1, "should have exactly one case");
  assert.equal(listBody.cases[0].caseNumber, caseBody.case.caseNumber, "case number matches");
  assert.equal(listBody.cases[0].status, "REGISTERED", "case status matches");

  // Get the case detail
  const get = await request(`/api/cases/${caseBody.case.id}`, { cookie: presidentCookie });
  assertStatus(get, 200, "get case detail");
  const detail = (await get.json()) as { case: any; evidence: any[]; investigators: any[]; history: any[] };
  assert.ok(detail.case.id, "case id present");
  assert.ok(Array.isArray(detail.evidence), "evidence array present");
  assert.ok(Array.isArray(detail.investigators), "investigators array present");
  assert.ok(Array.isArray(detail.history), "history array present");
  // A newly created case should have a CASE_VIEWED audit entry
  const viewActions = detail.history.filter((h: { action: string }) => h.action === "CASE_VIEWED");
  assert.ok(viewActions.length > 0, "should have CASE_VIEWED history entry after detail fetch");
});

test("campus‑scoped Secretary can list cases but not create", async () => {
  // Try to create – should be forbidden
  const create = await request("/api/cases", {
    method: "POST",
    cookie: campusCookie,
    body: {
      studentId: "STU-2001",
      caseType: "Conduct",
      description: "test",
      incidentDate: "2026-11-15T10:00:00Z",
      location: "Room 302",
    },
  });
  assertStatus(create, 403, "Secretary create case denied");

  // List cases should succeed
  const list = await request("/api/cases?pageSize=10", { cookie: campusCookie });
  assertStatus(list, 200, "Secretary list cases");
  const listBody = (await list.json()) as { total: number; cases: Array<{ id: string }> };
  assert.ok(listBody.total >= 0, "list should return total");
});

test("member (no case:read) cannot list cases", async () => {
  const list = await request("/api/cases?pageSize=10", { cookie: memberCookie });
  assertStatus(list, 403, "member list cases denied");
});

test("PF President can update case status and add findings", async () => {
  // First create a case
  const create = await request("/api/students", {
    method: "POST",
    cookie: presidentCookie,
    body: { ...studentInput, campusId: campusA.id },
  });
  assertStatus(create, 201, "student creation for update test");
  const stu = (await create.json()).student;
  const createCase = await request("/api/cases", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      studentId: stu.studentId,
      caseType: "Conduct",
      description: "Initial description",
      incidentDate: "2026-11-15T10:00:00Z",
      location: "Room 302",
    },
  });
  assertStatus(createCase, 201, "case creation for update test");
  const createdCase = (await createCase.json()).case;
  const caseId = createdCase.id;

  // Update status to RESOLVED with reason
  const update = await request(`/api/cases/${caseId}`, {
    method: "PATCH",
    cookie: presidentCookie,
    body: {
      status: "RESOLVED",
      statusReason: "Issue resolved after mediation.",
      findings: "Student agreed to attend anger‑management workshop.",
    },
  });
  assertStatus(update, 200, "update case status");
  const updBody = (await update.json()) as { case: { status: string; reopenReason?: string; resolvedAt?: string; findings?: string } };
  assert.equal(updBody.case.status, "RESOLVED", "status should be RESOLVED");
  assert.equal(updBody.case.reopenReason, "Issue resolved after mediation.", "reopenReason stored");
  assert.ok(updBody.case.resolvedAt, "resolvedAt should be set");
  assert.equal(updBody.case.findings, "Student agreed to attend anger‑management workshop.", "findings stored");

  // List and verify the updated case
  const list = await request("/api/cases?pageSize=10", { cookie: presidentCookie });
  assertStatus(list, 200, "list after update");
  const listBody = (await list.json()) as { total: number; cases: Array<{ id: string; status: string }> };
  const updatedCase = listBody.cases.find(c => c.id === caseId);
  assert.ok(updatedCase, "updated case should appear in list");
  assert.equal(updatedCase.status, "RESOLVED", "list should reflect RESOLVED");
});

test("PF President can add evidence to a case", async () => {
  // Create a student and case as before
  const create = await request("/api/students", {
    method: "POST",
    cookie: presidentCookie,
    body: { ...studentInput, campusId: campusA.id },
  });
  assertStatus(create, 201, "student creation for evidence test");
  const stu = (await create.json()).student;
  const createCase = await request("/api/cases", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      studentId: stu.studentId,
      caseType: "Conduct",
      description: "Evidence test case",
      incidentDate: "2026-11-15T10:00:00Z",
      location: "Room 302",
    },
  });
  assertStatus(createCase, 201, "case creation for evidence test");
  const caseId = (await createCase.json()).case.id;

  // Add evidence (base64‑encoded small PNG data)
  const evidenceBody = await request("/api/cases", {
    method: "PATCH",
    cookie: presidentCookie,
    body: {
      evidence: [
        {
          fileName: "evidence.png",
          mimeType: "image/png",
          contentBase64: base64("dummy png data that is not really a png but satisfies base64 regex"),
        },
      ],
    },
  });
  assertStatus(evidenceBody, 200, "add evidence");
  const evBody = (await evidenceBody.json()) as { case: any; evidence: any[] };
  assert.ok(evBody.evidence.length === 1, "should have one evidence entry");
  assert.equal(evBody.evidence[0].fileName, "evidence.png", "fileName stored");
  assert.equal(evBody.evidence[0].mimeType, "image/png", "mimeType stored");
  assert.ok(evBody.evidence[0].size > 0, "size should be > 0");
});

test("case cannot be reopened from a non‑RESOLVED status", async () => {
  // Create a case with status UNDER_REVIEW
  const create = await request("/api/students", {
    method: "POST",
    cookie: presidentCookie,
    body: { ...studentInput, campusId: campusA.id },
  });
  assertStatus(create, 201, "student creation");
  const createCase = await request("/api/cases", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      studentId: "STU-2001",
      caseType: "Conduct",
      description: "Cannot reopen",
      incidentDate: "2026-11-15T10:00:00Z",
      location: "Room 302",
    },
  });
  assertStatus(createCase, 201, "case creation");
  const caseId = (await createCase.json()).case.id;

  // Try to set status to REOPENED without a resolved prior status
  const update = await request(`/api/cases/${caseId}`, {
    method: "PATCH",
    cookie: presidentCookie,
    body: {
      status: "REOPENED",
    },
  });
  assertStatus(update, 400, "reopen without resolved should be denied");
});