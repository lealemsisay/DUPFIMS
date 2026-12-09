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
let studentA: { id: string; studentId: string };
let studentB: { id: string; studentId: string };
const cookies = new Map<string, string>();

async function request(path: string, options: { method?: string; body?: unknown; cookie?: string } = {}) {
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
  const response = await request("/api/auth/login", { method: "POST", body: { username, password: "Temp1234" } });
  assert.equal(response.status, 200, `login failed for ${username}`);
  const cookie = response.headers.getSetCookie().map((entry) => entry.split(";")[0]).find((entry) => entry.startsWith("dupfims_session="))!;
  cookies.set(username, cookie);
  return cookie;
}

async function api(username: string, path: string, options: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...options, cookie: cookies.get(username)! });
  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json().catch(() => null) : null;
  return { status: response.status, body: body as any, headers: response.headers };
}

function tomorrowInput() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}
function todayInput() {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}

before(async () => {
  await resetTestDatabase();
  campusA = await prisma.campus.create({ data: { code: "CASEA", name: "Case Campus A" }, select: { id: true, code: true } });
  campusB = await prisma.campus.create({ data: { code: "CASEB", name: "Case Campus B" }, select: { id: true, code: true } });

  const studentData = (studentId: string, campusId: string, fullName: string) => ({
    studentId,
    fullName,
    sex: "FEMALE" as const,
    phoneNumber: "0912345678",
    department: "Engineering",
    program: "Civil Engineering",
    batch: "2026",
    academicYear: "2026/2027",
    yearOfStudy: 1,
    block: "A",
    dormitory: "Dorm 1",
    room: "101",
    campusId,
  });
  studentA = await prisma.student.create({ data: studentData("CASE-STU-A", campusA.id, "Student Alpha"), select: { id: true, studentId: true } });
  studentB = await prisma.student.create({ data: studentData("CASE-STU-B", campusB.id, "Student Beta"), select: { id: true, studentId: true } });

  const pfPresident = await createFixtureUser({ fullName: "Case PF President", username: "case.pfp", roleName: "Peace Forum President", password: "Temp1234" });
  const secretary = await createFixtureUser({ fullName: "Case Secretary", username: "case.secretary", roleName: "Secretary", password: "Temp1234" });
  const women = await createFixtureUser({ fullName: "Case Women Affairs", username: "case.women", roleName: "Women Affairs", password: "Temp1234" });
  await createFixtureUser({ fullName: "Case Outsider", username: "case.outsider", roleName: "President's Office Staff", password: "Temp1234" });
  await createFixtureUser({ fullName: "Case System Admin", username: "case.admin", roleName: "System Administrator", password: "Temp1234" });
  void pfPresident;

  for (const scoped of [secretary, women]) {
    await prisma.userCampus.create({ data: { userId: scoped.id, campusId: campusA.id, isPrimary: true } });
  }

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  for (const username of ["case.pfp", "case.secretary", "case.women", "case.outsider", "case.admin"]) {
    await login(username);
  }
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

function caseBody(studentId: string, overrides: Record<string, unknown> = {}) {
  return {
    studentId,
    campusId: campusA.id,
    caseType: "Conduct",
    description: "Case registration and visibility verification.",
    incidentDate: todayInput(),
    location: "Main Hall",
    ...overrides,
  };
}

test("Student ID verification retrieves existing records and never creates students", async () => {
  const before = await prisma.student.count();
  const verified = await api("case.pfp", `/api/cases/student-verify?studentId=${studentA.studentId}`);
  assert.equal(verified.status, 200);
  assert.equal(verified.body.student.id, studentA.id);
  assert.equal(verified.body.student.fullName, "Student Alpha");
  assert.equal(verified.body.student.campus.id, campusA.id);

  const missing = await api("case.pfp", "/api/cases/student-verify?studentId=DOES-NOT-EXIST");
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /student system/i);
  assert.equal(await prisma.student.count(), before, "verification never creates students");
});

test("Student ID pre-check reports an existing student without blocking registration", async () => {
  const match = await api("case.pfp", `/api/cases/student-match?studentId=${studentA.studentId}`);
  assert.equal(match.status, 200);
  assert.equal(match.body.exists, true);
  assert.equal(match.body.student.id, studentA.id);
  assert.equal(match.body.student.fullName, "Student Alpha");
  assert.equal(match.body.student.campus.id, campusA.id);

  const missing = await api("case.pfp", "/api/cases/student-match?studentId=FRESH-STUDENT-1");
  assert.equal(missing.status, 200);
  assert.equal(missing.body.exists, false);
  assert.equal(missing.body.student, null);
});

test("case registration links existing students and stores details for students who are not registered", async () => {
  const before = await prisma.student.count();
  const existing = await api("case.pfp", "/api/cases", { method: "POST", body: caseBody(studentA.studentId) });
  assert.equal(existing.status, 201, JSON.stringify(existing.body));
  assert.equal(existing.body.case.student.id, studentA.id);
  assert.equal(existing.body.case.student.studentId, studentA.studentId);
  assert.equal(existing.body.case.student.linked, true);
  assert.equal(await prisma.student.count(), before, "no student record created during case registration");

  // A Student ID that is not in the student database no longer blocks registration.
  const unknown = await api("case.pfp", "/api/cases", {
    method: "POST",
    body: caseBody("NOT-A-STUDENT", {
      studentName: "Unregistered Student",
      studentSex: "MALE",
      studentPhone: "0999000111",
      studentBlock: "D",
      studentDormitory: "Dorm 7",
    }),
  });
  assert.equal(unknown.status, 201, JSON.stringify(unknown.body));
  assert.equal(unknown.body.case.student.id, null);
  assert.equal(unknown.body.case.student.studentId, "NOT-A-STUDENT");
  assert.equal(unknown.body.case.student.fullName, "Unregistered Student");
  assert.equal(unknown.body.case.student.sex, "MALE");
  assert.equal(unknown.body.case.student.phoneNumber, "0999000111");
  assert.equal(unknown.body.case.student.block, "D");
  assert.equal(unknown.body.case.student.dormitory, "Dorm 7");
  assert.equal(unknown.body.case.student.linked, false);
  assert.equal(await prisma.student.count(), before, "unregistered cases never create a student record");

  // The unlinked case appears in the normal list and detail views.
  const list = await api("case.pfp", "/api/cases?search=NOT-A-STUDENT");
  assert.equal(list.status, 200);
  assert.ok(
    (list.body.cases as Array<{ id: string; student: { fullName: string } }>).some(
      (item) => item.id === unknown.body.case.id && item.student.fullName === "Unregistered Student",
    ),
    "unregistered case appears in the case list",
  );
  const detail = await api("case.women", `/api/cases/${unknown.body.case.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.student.fullName, "Unregistered Student");

  // One existing student can have multiple cases; the record is reused.
  const second = await api("case.pfp", "/api/cases", { method: "POST", body: caseBody(studentA.studentId) });
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.equal(second.body.case.student.id, studentA.id);
  const linked = await prisma.disciplinaryCase.count({ where: { studentId: studentA.id } });
  assert.ok(linked >= 2, "the same student is linked to multiple cases");
  assert.equal(await prisma.student.count(), before, "no duplicate student is created");
});

test("unregistered cases require the entered full name and sex", async () => {
  const noName = await api("case.pfp", "/api/cases", {
    method: "POST",
    body: caseBody("NEW-STUDENT-2"),
  });
  assert.equal(noName.status, 400, JSON.stringify(noName.body));
  assert.match(noName.body.error, /full name/i);

  const noSex = await api("case.pfp", "/api/cases", {
    method: "POST",
    body: caseBody("NEW-STUDENT-2", { studentName: "New Student" }),
  });
  assert.equal(noSex.status, 400, JSON.stringify(noSex.body));
  assert.match(noSex.body.error, /sex/i);
});

test("future incident dates are rejected by the backend; today and past dates are accepted", async () => {
  const future = await api("case.pfp", "/api/cases", { method: "POST", body: caseBody(studentA.studentId, { incidentDate: tomorrowInput() }) });
  assert.equal(future.status, 400, JSON.stringify(future.body));
  assert.match(future.body.error, /future/i);

  const created = await api("case.pfp", "/api/cases", { method: "POST", body: caseBody(studentA.studentId) });
  assert.equal(created.status, 201);
  const past = await api("case.pfp", "/api/cases", { method: "POST", body: caseBody(studentA.studentId, { incidentDate: "2020-01-15" }) });
  assert.equal(past.status, 201);

  const updateFuture = await api("case.pfp", `/api/cases/${created.body.case.id}`, { method: "PATCH", body: { incidentDate: tomorrowInput() } });
  assert.equal(updateFuture.status, 400, JSON.stringify(updateFuture.body));
  const updateToday = await api("case.pfp", `/api/cases/${created.body.case.id}`, { method: "PATCH", body: { incidentDate: todayInput() } });
  assert.equal(updateToday.status, 200);
});

test("cases are visible to every authorized Peace Forum role across campuses and hidden from outsiders", async () => {
  const created = await api("case.pfp", "/api/cases", { method: "POST", body: caseBody(studentB.studentId, { campusId: campusB.id }) });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const caseId = created.body.case.id as string;

  // Campus-scoped PF roles still see a case registered in another campus.
  for (const username of ["case.secretary", "case.women"]) {
    const list = await api(username, "/api/cases?pageSize=100");
    assert.equal(list.status, 200);
    assert.ok((list.body.cases as Array<{ id: string }>).some((item) => item.id === caseId), `${username} sees the cross-campus case list`);
    assert.equal((await api(username, `/api/cases/${caseId}`)).status, 200, `${username} opens the cross-campus case`);
  }

  // Confidentiality outside the authorized PF roles is preserved.
  for (const username of ["case.outsider", "case.admin"]) {
    assert.equal((await api(username, "/api/cases")).status, 403, `${username} cannot list cases`);
    assert.equal((await api(username, `/api/cases/${caseId}`)).status, 403, `${username} cannot open cases`);
  }
});

test("case attachments are listed, previewable for images/PDF, downloadable otherwise, and permission protected", async () => {
  const created = await api("case.pfp", "/api/cases", { method: "POST", body: caseBody(studentA.studentId) });
  assert.equal(created.status, 201);
  const caseId = created.body.case.id as string;
  const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
  const updated = await api("case.pfp", `/api/cases/${caseId}`, {
    method: "PATCH",
    body: {
      evidence: [
        { fileName: "photo.png", mimeType: "image/png", contentBase64: png },
        { fileName: "notes.txt", mimeType: "text/plain", contentBase64: Buffer.from("evidence notes").toString("base64") },
      ],
    },
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  const detail = await api("case.secretary", `/api/cases/${caseId}`);
  assert.equal(detail.status, 200);
  const evidence = detail.body.evidence as Array<{ id: string; fileName: string; mimeType: string }>;
  assert.equal(evidence.length, 2, "all attached files are displayed to authorized readers");

  const image = evidence.find((item) => item.mimeType === "image/png")!;
  const text = evidence.find((item) => item.mimeType === "text/plain")!;

  const imagePreview = await request(`/api/cases/${caseId}/evidence/${image.id}?preview=1`, { cookie: cookies.get("case.secretary")! });
  assert.equal(imagePreview.status, 200);
  assert.match(imagePreview.headers.get("content-disposition") ?? "", /^inline/);
  assert.equal(imagePreview.headers.get("content-type"), "image/png");

  const textPreview = await request(`/api/cases/${caseId}/evidence/${text.id}?preview=1`, { cookie: cookies.get("case.secretary")! });
  assert.equal(textPreview.status, 200);
  assert.match(textPreview.headers.get("content-disposition") ?? "", /^attachment/);

  const textDownload = await request(`/api/cases/${caseId}/evidence/${text.id}`, { cookie: cookies.get("case.secretary")! });
  assert.equal(textDownload.status, 200);
  assert.equal(await textDownload.text(), "evidence notes");

  // Outside the authorized roles the attachment is not readable.
  const denied = await request(`/api/cases/${caseId}/evidence/${image.id}?preview=1`, { cookie: cookies.get("case.outsider")! });
  assert.ok([403, 404].includes(denied.status), `outsider denied, got ${denied.status}`);
});
