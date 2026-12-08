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
let president: { id: string; username: string };
let vicePresident: { id: string; username: string };
let secretary: { id: string; username: string };
let member: { id: string; username: string };
let passwordUser: { id: string; username: string };
let other: { id: string; username: string };
let uniPresident: { id: string; username: string };

let presidentCookie: string;
let vicePresidentCookie: string;
let secretaryCookie: string;
let memberCookie: string;
let uniPresidentCookie: string;

const tinyPng =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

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

function assertStatus(
  response: Awaited<ReturnType<typeof request>>,
  expected: number,
  label: string,
) {
  assert.equal(response.status, expected, `${label}: expected ${expected}, got ${response.status}`);
}

function studentBody(studentId: string, campusId: string, overrides: Record<string, unknown> = {}) {
  return {
    studentId,
    fullName: "Analytics Student",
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
    campusId,
    ...overrides,
  };
}

async function createStudent(
  cookie: string,
  studentId: string,
  campusId: string,
  overrides: Record<string, unknown> = {},
) {
  const response = await request("/api/students", {
    method: "POST",
    cookie,
    body: studentBody(studentId, campusId, overrides),
  });
  assertStatus(response, 201, `create student ${studentId}`);
  return (await response.json()).student as { id: string; studentId: string };
}

before(async () => {
  await resetTestDatabase();
  campusA = await prisma.campus.create({
    data: { code: "ANALYTICSA", name: "Analytics Campus A" },
    select: { id: true, code: true },
  });
  campusB = await prisma.campus.create({
    data: { code: "ANALYTICSB", name: "Analytics Campus B" },
    select: { id: true, code: true },
  });

  president = await createFixtureUser({
    fullName: "Rita Reports President",
    username: "rep.president",
    roleName: "Peace Forum President",
    password: "Temp1234",
  });
  vicePresident = await createFixtureUser({
    fullName: "Victor Reports Vice President",
    username: "rep.vicepresident",
    roleName: "Peace Forum Vice President",
    password: "Temp1234",
  });
  secretary = await createFixtureUser({
    fullName: "Sara Reports Secretary",
    username: "rep.secretary",
    roleName: "Secretary",
    password: "Temp1234",
  });
  member = await createFixtureUser({
    fullName: "Mona Reports Member",
    username: "rep.member",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
  passwordUser = await createFixtureUser({
    fullName: "Peter Password",
    username: "rep.password",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
  other = await createFixtureUser({
    fullName: "Olga Other",
    username: "rep.other",
    roleName: "Women Affairs",
    password: "Temp1234",
  });
  uniPresident = await createFixtureUser({
    fullName: "Umar University President",
    username: "rep.unipresident",
    roleName: "University President",
    password: "Temp1234",
  });
  await prisma.user.update({
    where: { id: other.id },
    data: { email: "rep.other@test.local" },
  });

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;

  presidentCookie = await login(president.username);
  vicePresidentCookie = await login(vicePresident.username);
  secretaryCookie = await login(secretary.username);
  memberCookie = await login(member.username);
  uniPresidentCookie = await login(uniPresident.username);

  const studentA = await createStudent(presidentCookie, "ANA-001", campusA.id, {
    fullName: "Campus A Student",
  });
  await createStudent(presidentCookie, "ANA-002", campusA.id, {
    fullName: "Second Campus A Student",
  });
  await createStudent(presidentCookie, "ANA-003", campusB.id, {
    fullName: "Campus B Student",
  });

  const caseResponse = await request("/api/cases", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      studentId: studentA.studentId,
      caseType: "Conduct",
      description: "Analytics case for reporting.",
      incidentDate: "2026-11-15T10:00:00Z",
      location: "Room 101",
      resolverIds: [vicePresident.id],
    },
  });
  assertStatus(caseResponse, 201, "create analytics case");

  const publicReport = await request("/api/reports", {
    method: "POST",
    body: {
      studentId: "ANA-001",
      fullName: "Campus A Student",
      problemDescription: "Public report included in analytics.",
    },
  });
  assertStatus(publicReport, 201, "create public report");
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

test("reports require report permission", async () => {
  const denied = await request("/api/reports/analytics", { cookie: memberCookie });
  assert.equal(denied.status, 403);

  const secretaryView = await request("/api/reports/analytics", {
    cookie: secretaryCookie,
  });
  assertStatus(secretaryView, 200, "secretary can view reports");

  const vicePresidentView = await request("/api/reports/analytics", {
    cookie: vicePresidentCookie,
  });
  assertStatus(vicePresidentView, 200, "reports:manage is enough to view reports");
});

test("analytics returns real database figures", async () => {
  const response = await request("/api/reports/analytics", {
    cookie: presidentCookie,
  });
  assertStatus(response, 200, "load analytics");
  const body = (await response.json()) as any;

  const studentCount = await prisma.student.count();
  const caseCount = await prisma.disciplinaryCase.count();
  const reportCount = await prisma.publicReport.count();

  assert.equal(body.cards.students.total, studentCount);
  assert.equal(body.cards.cases.total, caseCount);
  assert.equal(body.cards.publicReports.total, reportCount);
  assert.ok(Array.isArray(body.monthlyCases));
  assert.ok(Array.isArray(body.caseStatusBreakdown));
  assert.ok(body.recentCases.some((record: any) => record.caseNumber));
  assert.equal(body.cards.users.total, await prisma.user.count());
  assert.equal(body.cards.messages.conversations, 0);
  assert.ok(Array.isArray(body.campusBreakdown));
});

test("analytics honours campus and date filters", async () => {
  const campusAStudents = await prisma.student.count({
    where: { campusId: campusA.id },
  });
  const campusAResponse = await request(
    `/api/reports/analytics?campusId=${campusA.id}`,
    { cookie: presidentCookie },
  );
  assertStatus(campusAResponse, 200, "campus filtered analytics");
  const campusABody = (await campusAResponse.json()) as any;
  assert.equal(campusABody.campus.id, campusA.id);
  assert.equal(campusABody.cards.students.total, campusAStudents);
  assert.equal(
    campusABody.cards.cases.total,
    await prisma.disciplinaryCase.count({ where: { campusId: campusA.id } }),
  );

  const futureResponse = await request(
    "/api/reports/analytics?from=2099-01-01&to=2099-12-31",
    { cookie: presidentCookie },
  );
  assertStatus(futureResponse, 200, "date filtered analytics");
  const futureBody = (await futureResponse.json()) as any;
  assert.equal(futureBody.cards.students.newInRange, 0);
  assert.equal(futureBody.cards.cases.newInRange, 0);
  assert.equal(futureBody.cards.publicReports.newInRange, 0);
  assert.equal(futureBody.monthlyCases.length, 12);
});

test("analytics exports CSV, Excel and PDF", async () => {
  const csv = await request("/api/reports/analytics/export?format=csv", {
    cookie: presidentCookie,
  });
  assertStatus(csv, 200, "csv export");
  const csvBody = (await csv.json()) as {
    fileName: string;
    contentBase64: string;
    contentType: string;
  };
  assert.match(csvBody.fileName, /\.csv$/);
  const csvText = Buffer.from(csvBody.contentBase64, "base64").toString("utf8");
  assert.match(csvText, /Students/);
  assert.match(csvText, /Total students/);

  const xlsx = await request("/api/reports/analytics/export?format=xlsx", {
    cookie: presidentCookie,
  });
  assertStatus(xlsx, 200, "xlsx export");
  const xlsxBody = (await xlsx.json()) as { fileName: string; contentBase64: string };
  assert.match(xlsxBody.fileName, /\.xlsx$/);
  assert.ok(Buffer.from(xlsxBody.contentBase64, "base64").length > 100);

  const pdf = await request("/api/reports/analytics/export?format=pdf", {
    cookie: presidentCookie,
  });
  assertStatus(pdf, 200, "pdf export");
  const pdfBody = (await pdf.json()) as { fileName: string; contentBase64: string };
  assert.match(pdfBody.fileName, /\.pdf$/);
  const pdfBytes = Buffer.from(pdfBody.contentBase64, "base64");
  assert.equal(pdfBytes.subarray(0, 4).toString("utf8"), "%PDF");

  const denied = await request("/api/reports/analytics/export?format=csv", {
    cookie: memberCookie,
  });
  assert.equal(denied.status, 403);
});

test("sensitive report sections stay hidden without permission", async () => {
  const response = await request("/api/reports/analytics", {
    cookie: uniPresidentCookie,
  });
  assertStatus(response, 200, "university president analytics");
  const body = (await response.json()) as any;
  assert.equal(body.cards.students === null, false);
  assert.equal(body.cards.cases, null, "university president has no case access");
  assert.equal(body.cards.users, null, "university president has no user statistics access");
  assert.equal(body.recentCases.length, 0);
});

test("a user can view and update their own profile", async () => {
  const response = await request("/api/profile", { cookie: memberCookie });
  assertStatus(response, 200, "load profile");
  const body = (await response.json()) as any;
  assert.equal(body.profile.username, member.username);
  assert.equal(body.profile.fullName, "Mona Reports Member");
  assert.ok(body.profile.roles.some((role: any) => role.name === "Peace Values Education"));

  const updated = await request("/api/profile", {
    method: "PATCH",
    cookie: memberCookie,
    body: {
      fullName: "Mona Updated Member",
      email: "mona.updated@test.local",
      phoneNumber: "+251900000000",
    },
  });
  assertStatus(updated, 200, "update profile");
  const updatedBody = (await updated.json()) as any;
  assert.equal(updatedBody.profile.fullName, "Mona Updated Member");
  assert.equal(updatedBody.profile.email, "mona.updated@test.local");
  assert.equal(updatedBody.profile.phoneNumber, "+251900000000");

  const stored = await prisma.user.findUniqueOrThrow({
    where: { id: member.id },
    select: { fullName: true, email: true, phoneNumber: true },
  });
  assert.equal(stored.fullName, "Mona Updated Member");
  assert.equal(stored.email, "mona.updated@test.local");

  const invalidEmail = await request("/api/profile", {
    method: "PATCH",
    cookie: memberCookie,
    body: { email: "not-an-email" },
  });
  assert.equal(invalidEmail.status, 400);

  await prisma.user.update({
    where: { id: other.id },
    data: { email: "rep.other@test.local" },
  });
  const conflicting = await request("/api/profile", {
    method: "PATCH",
    cookie: memberCookie,
    body: { email: "rep.other@test.local" },
  });
  assert.equal(conflicting.status, 409);
});

test("profile photos can be uploaded, fetched and removed", async () => {
  const upload = await request("/api/profile/photo", {
    method: "PUT",
    cookie: memberCookie,
    body: { mimeType: "image/png", contentBase64: tinyPng },
  });
  assertStatus(upload, 200, "upload profile photo");
  const uploadBody = (await upload.json()) as any;
  assert.equal(uploadBody.profile.hasPhoto, true);

  const photo = await request("/api/profile/photo", { cookie: memberCookie });
  assertStatus(photo, 200, "fetch profile photo");
  assert.equal(photo.headers.get("content-type"), "image/png");
  const bytes = Buffer.from(await photo.arrayBuffer());
  assert.equal(bytes.toString("base64"), tinyPng);

  const remove = await request("/api/profile/photo", {
    method: "DELETE",
    cookie: memberCookie,
    body: {},
  });
  assertStatus(remove, 200, "remove profile photo");
  const removeBody = (await remove.json()) as any;
  assert.equal(removeBody.profile.hasPhoto, false);

  const missing = await request("/api/profile/photo", { cookie: memberCookie });
  assert.equal(missing.status, 404);
});

test("profile password change updates the sign-in password", async () => {
  const cookie = await login(passwordUser.username);
  const changed = await request("/api/auth/change-password", {
    method: "POST",
    cookie,
    body: {
      currentPassword: "Temp1234",
      newPassword: "NewPass1",
      confirmPassword: "NewPass1",
    },
  });
  assertStatus(changed, 200, "change password");
  const changedBody = (await changed.json()) as { redirectTo?: string };
  assert.equal(changedBody.redirectTo, "/dashboard");

  const oldLogin = await request("/api/auth/login", {
    method: "POST",
    body: { username: passwordUser.username, password: "Temp1234" },
  });
  assert.equal(oldLogin.status, 401);

  await login(passwordUser.username, "NewPass1");
});
