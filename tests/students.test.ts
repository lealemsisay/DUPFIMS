import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { createWorkbook } from "../backend/students/spreadsheet";
import { verifyPassword } from "../src/lib/password";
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

test("authorized officers can register, search, update, and audit student records", async () => {
  const create = await request("/api/students", {
    method: "POST",
    cookie: presidentCookie,
    body: { ...studentInput, campusId: campusA.id },
  });
  assert.equal(create.status, 201);
  const created = ((await create.json()) as { student: { id: string; studentId: string } }).student;
  assert.equal(created.studentId, "STU-2001");

  const list = await request("/api/students?search=Test%20Student&pageSize=10", {
    cookie: presidentCookie,
  });
  assert.equal(list.status, 200, await list.clone().text());
  const listBody = (await list.json()) as { total: number; students: Array<{ id: string }> };
  assert.equal(listBody.total, 1);
  assert.equal(listBody.students[0]?.id, created.id);

  const detail = await request(`/api/students/${created.id}`, { cookie: presidentCookie });
  assert.equal(detail.status, 200);
  const detailBody = (await detail.json()) as { phoneNumber: string; history: unknown[] };
  assert.equal(detailBody.phoneNumber, "0912345678");
  assert.equal(detailBody.history.length, 1);

  const update = await request(`/api/students/${created.id}`, {
    method: "PUT",
    cookie: presidentCookie,
    body: { room: "102" },
  });
  assert.equal(update.status, 200);
  const updated = ((await update.json()) as { student: { room: string } }).student;
  assert.equal(updated.room, "102");

  const history = await prisma.studentHistory.findMany({
    where: { recordId: created.id },
    select: { action: true },
  });
  assert.deepEqual(
    history.map((entry) => entry.action).sort(),
    ["STUDENT_REGISTERED", "STUDENT_UPDATED"],
  );
});

test("campus-scoped users only see and edit students in authorized campuses", async () => {
  const visible = await request("/api/students", { cookie: campusCookie });
  assert.equal(visible.status, 200);
  const visibleBody = (await visible.json()) as { total: number };
  assert.equal(visibleBody.total, 1);

  const denied = await request("/api/students", {
    method: "POST",
    cookie: campusCookie,
    body: { ...studentInput, studentId: "STU-2002", campusId: campusB.id },
  });
  assert.equal(denied.status, 403);
  const deniedBody = (await denied.json()) as { code: string };
  assert.equal(deniedBody.code, "CAMPUS_ACCESS_DENIED");

  const unauthorized = await request("/api/students", { cookie: memberCookie });
  assert.equal(unauthorized.status, 403);
  const unauthorizedBody = (await unauthorized.json()) as { code: string };
  assert.equal(unauthorizedBody.code, "STUDENT_PERMISSION_DENIED");
});

test("CSV import provisions student records and ID-based login accounts", async () => {
  const csv = [
    "Student ID,Full name,Department,Campus,Program,Academic year",
    "STU-3001,Imported One,Engineering,CAMPUSA,Engineering,2026/2027",
    "STU-3002,Imported Two,Education,CAMPUSB,Education,2026/2027",
  ].join("\n");
  const validate = await request("/api/students/import/validate", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      fileName: "students.csv",
      contentBase64: base64(csv),
      roleName: "President's Office Staff",
      createAccounts: true,
    },
  });
  assert.equal(validate.status, 200);
  const preview = (await validate.json()) as {
    validCount: number;
    errors: string[];
    rows: Array<{ errors: string[] }>;
  };
  assert.deepEqual(preview.errors, []);
  assert.equal(
    preview.validCount,
    2,
    JSON.stringify(preview.rows.map((row) => row.errors)),
  );
  assert.equal(preview.rows.length, 2);

  const imported = await request("/api/students/import", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      fileName: "students.csv",
      contentBase64: base64(csv),
      roleName: "President's Office Staff",
      createAccounts: true,
    },
  });
  assert.equal(imported.status, 201);
  const importedBody = (await imported.json()) as { imported: number; accountsCreated: number };
  assert.equal(importedBody.imported, 2);
  assert.equal(importedBody.accountsCreated, 2);

  const user = await prisma.user.findUniqueOrThrow({
    where: { username: "STU-3001" },
    select: { passwordHash: true, mustChangePassword: true },
  });
  assert.equal(user.mustChangePassword, true);
  assert.equal(await verifyPassword("STU-3001", user.passwordHash), true);

  const loginResponse = await request("/api/auth/login", {
    method: "POST",
    body: { username: "STU-3001", password: "STU-3001" },
  });
  assert.equal(loginResponse.status, 200);
  const loginBody = (await loginResponse.json()) as { redirectTo: string };
  assert.equal(loginBody.redirectTo, "/change-password");

  const duplicate = await request("/api/students/import", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      fileName: "students.csv",
      contentBase64: base64(csv),
      roleName: "President's Office Staff",
      createAccounts: false,
    },
  });
  assert.equal(duplicate.status, 400);
});

test("XLSX imports accept ID and name header aliases", async () => {
  const workbook = createWorkbook(
    ["ID", "Name", "Dept", "Campus"],
    [["STU-4001", "Excel Student", "Science", "CAMPUSA"]],
  );
  const validate = await request("/api/students/import/validate", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      fileName: "students.xlsx",
      contentBase64: workbook.toString("base64"),
      roleName: "President's Office Staff",
      createAccounts: false,
    },
  });
  assert.equal(validate.status, 200);
  const preview = (await validate.json()) as {
    validCount: number;
    errors: string[];
    rows: Array<{ errors: string[]; student?: { fullName: string; department: string } }>;
  };
  assert.deepEqual(preview.errors, []);
  assert.equal(
    preview.validCount,
    1,
    JSON.stringify(preview.rows.map((row) => row.errors)),
  );
  assert.equal(preview.rows[0]?.student?.fullName, "Excel Student");
  assert.equal(preview.rows[0]?.student?.department, "Science");
});

test("exports honor campus scope and selected format", async () => {
  const csv = await request("/api/students/export?format=csv", { cookie: campusCookie });
  assert.equal(csv.status, 200, await csv.clone().text());
  const csvBody = (await csv.json()) as { contentBase64: string; fileName: string };
  const csvText = Buffer.from(csvBody.contentBase64, "base64").toString("utf8");
  assert.match(csvText, /STU-2001/);
  assert.doesNotMatch(csvText, /STU-3002/);
  assert.match(csvBody.fileName, /\.csv$/);

  const xlsx = await request("/api/students/export?format=xlsx", { cookie: presidentCookie });
  assert.equal(xlsx.status, 200);
  const xlsxBody = (await xlsx.json()) as { contentType: string; fileName: string };
  assert.match(xlsxBody.contentType, /spreadsheetml/);
  assert.match(xlsxBody.fileName, /\.xlsx$/);
});
