import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { parseSpreadsheet } from "../backend/students/spreadsheet";
import { UsernameAlreadyInUseError } from "../backend/users/user-repository";
import { UserManagementError, renameManagedUser } from "../backend/users/user-service";
import { resetTestDatabase } from "./helpers/test-db";
import { createCampusFixture, createFixtureUser } from "./helpers/fixtures";

const origin = "http://localhost:3000";

let server: Server | undefined;
let baseUrl: string;
let managerCookie: string | undefined;

function post(path: string, body: unknown, cookies?: string) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      ...(cookies ? { cookie: cookies } : {}),
    },
    body: JSON.stringify(body),
  });
}

function get(path: string, cookies?: string) {
  return fetch(`${baseUrl}${path}`, {
    headers: { ...(cookies ? { cookie: cookies } : {}) },
  });
}

function patch(path: string, body: unknown, cookies?: string) {
  return fetch(`${baseUrl}${path}`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      origin,
      ...(cookies ? { cookie: cookies } : {}),
    },
    body: JSON.stringify(body),
  });
}

function sessionCookieFrom(response: Response) {
  const setCookie = response.headers.getSetCookie();
  return setCookie
    .map((entry) => entry.split(";")[0])
    .find((entry) => entry.startsWith("dupfims_session="));
}

before(async () => {
  await resetTestDatabase();
  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  const manager = await createFixtureUser({
    fullName: "Export Manager",
    username: "export.manager",
    roleName: "Peace Forum President",
    password: "Temp1234",
  });
  const login = await post("/api/auth/login", {
    username: manager.username,
    password: "Temp1234",
  });
  assert.equal(login.status, 200);
  managerCookie = sessionCookieFrom(login);
  assert.ok(managerCookie, "an export manager session must be issued");
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

test("the System Administrator can rename any account dynamically", async () => {
  const admin = await prisma.user.findFirstOrThrow({
    where: { roles: { some: { role: { name: "System Administrator" } } } },
    select: { id: true },
  });
  const target = await createFixtureUser({
    fullName: "Rename Target",
    username: "rename.target",
    roleName: "President's Office Staff",
    password: "Temp1234",
  });

  const renamed = await renameManagedUser(admin.id, target.id, "System Administrator", {
    username: "New.Target-1",
  });

  assert.equal(renamed.username, "new.target-1");
  const audit = await prisma.auditLog.findFirst({
    where: { action: "USERNAME_CHANGED", entityId: target.id },
    orderBy: { createdAt: "desc" },
  });
  assert.deepEqual(audit?.detail, {
    previousUsername: "rename.target",
    username: "new.target-1",
  });
});

test("the System Administrator can rename their own protected account", async () => {
  const admin = await prisma.user.findFirstOrThrow({
    where: { roles: { some: { role: { name: "System Administrator" } } } },
    select: { id: true },
  });
  const renamed = await renameManagedUser(admin.id, admin.id, "System Administrator", {
    username: "Root.Admin",
  });
  assert.equal(renamed.username, "root.admin");
});

test("username changes reject conflicts and unauthorized managers", async () => {
  const admin = await prisma.user.findFirstOrThrow({
    where: { roles: { some: { role: { name: "System Administrator" } } } },
    select: { id: true },
  });
  const first = await createFixtureUser({
    fullName: "First Rename",
    username: "first.rename",
    roleName: "President's Office Staff",
    password: "Temp1234",
  });
  const second = await createFixtureUser({
    fullName: "Second Rename",
    username: "second.rename",
    roleName: "President's Office Staff",
    password: "Temp1234",
  });

  await assert.rejects(
    () =>
      renameManagedUser(admin.id, second.id, "System Administrator", {
        username: "FIRST.RENAME",
      }),
    UsernameAlreadyInUseError,
  );
  await assert.rejects(
    () =>
      renameManagedUser(admin.id, first.id, "Peace Forum President", {
        username: "other.rename",
      }),
    (error: unknown) =>
      error instanceof UserManagementError && error.status === 403,
  );
});

test("authorized managers export filtered accounts as CSV, XLSX, and PDF", async () => {
  assert.ok(managerCookie);
  const campus = await createCampusFixture();
  const alpha = await createFixtureUser({
    fullName: "Alpha Officer",
    username: "alpha.officer",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
  await prisma.userCampus.create({
    data: { userId: alpha.id, campusId: campus.id },
  });
  await createFixtureUser({
    fullName: "Beta Officer",
    username: "beta.officer",
    roleName: "Women Affairs",
    password: "Temp1234",
  });

  const csv = await get("/api/users/export?format=csv&search=Alpha", managerCookie);
  assert.equal(csv.status, 200);
  const csvBody = (await csv.json()) as { contentBase64: string; fileName: string };
  assert.match(csvBody.fileName, /\.csv$/);
  const csvText = Buffer.from(csvBody.contentBase64, "base64").toString("utf8");
  assert.match(csvText, /Username,Full Name,Email/);
  assert.match(csvText, /alpha\.officer/);
  assert.match(csvText, /Test Campus/);
  assert.doesNotMatch(csvText, /beta\.officer/);

  const xlsx = await get("/api/users/export?format=xlsx&search=Alpha", managerCookie);
  assert.equal(xlsx.status, 200);
  const xlsxBody = (await xlsx.json()) as {
    contentBase64: string;
    contentType: string;
    fileName: string;
  };
  assert.match(xlsxBody.contentType, /spreadsheetml/);
  assert.match(xlsxBody.fileName, /\.xlsx$/);
  const table = parseSpreadsheet(xlsxBody.fileName, xlsxBody.contentBase64);
  assert.equal(table.headers[0], "Username");
  assert.equal(table.rows.length, 1);
  assert.equal(table.rows[0]?.Username, "alpha.officer");

  const pdf = await get("/api/users/export?format=pdf&search=Alpha", managerCookie);
  assert.equal(pdf.status, 200);
  const pdfBody = (await pdf.json()) as {
    contentBase64: string;
    contentType: string;
    fileName: string;
  };
  assert.equal(pdfBody.contentType, "application/pdf");
  assert.match(pdfBody.fileName, /\.pdf$/);
  assert.equal(
    Buffer.from(pdfBody.contentBase64, "base64").subarray(0, 4).toString(),
    "%PDF",
  );
});

test("users without management permission cannot export accounts", async () => {
  const viewer = await createFixtureUser({
    fullName: "Export Viewer",
    username: "export.viewer",
    roleName: "Peace Forum Vice President",
    password: "Temp1234",
  });
  const login = await post("/api/auth/login", {
    username: viewer.username,
    password: "Temp1234",
  });
  assert.equal(login.status, 200);
  const cookie = sessionCookieFrom(login);
  assert.ok(cookie, "a viewer session must be issued");

  const response = await get("/api/users/export?format=csv", cookie);
  assert.equal(response.status, 403);
});

test("archived accounts are filtered, cannot log in, and can be restored", async () => {
  assert.ok(managerCookie);
  const user = await createFixtureUser({
    fullName: "Archive User",
    username: "archive.user",
    roleName: "Women Affairs",
    password: "Temp1234",
  });
  const login = await post("/api/auth/login", {
    username: user.username,
    password: "Temp1234",
  });
  assert.equal(login.status, 200);
  const cookie = sessionCookieFrom(login);
  assert.ok(cookie);

  const archive = await patch(
    `/api/users/${user.id}/status`,
    { status: "ARCHIVED" },
    managerCookie,
  );
  assert.equal(archive.status, 200);
  const archiveBody = (await archive.json()) as { user: { status: string } };
  assert.equal(archiveBody.user.status, "ARCHIVED");
  assert.equal((await get("/api/auth/session", cookie)).status, 401);
  assert.equal(
    (await post("/api/auth/login", { username: user.username, password: "Temp1234" })).status,
    401,
  );

  const filtered = await get("/api/users/export?format=csv&status=ARCHIVED", managerCookie);
  assert.equal(filtered.status, 200);
  const filteredBody = (await filtered.json()) as { contentBase64: string };
  const filteredText = Buffer.from(filteredBody.contentBase64, "base64").toString("utf8");
  assert.match(filteredText, /archive\.user/);
  assert.doesNotMatch(filteredText, /alpha\.officer/);

  const audit = await prisma.auditLog.findFirst({
    where: { action: "USER_ARCHIVED", entityId: user.id },
  });
  assert.ok(audit);

  const restore = await patch(
    `/api/users/${user.id}/status`,
    { status: "ACTIVE" },
    managerCookie,
  );
  assert.equal(restore.status, 200);
  const restored = await post("/api/auth/login", {
    username: user.username,
    password: "Temp1234",
  });
  assert.equal(restored.status, 200);
});

test("audit log entries cannot be updated or deleted", async () => {
  const entry = await prisma.auditLog.create({
    data: {
      action: "IMMUTABILITY_TEST",
      entityType: "Test",
      detail: { value: "original" },
    },
    select: { id: true },
  });

  await assert.rejects(() =>
    prisma.auditLog.update({
      where: { id: entry.id },
      data: { action: "TAMPERED" },
    }),
  );
  await assert.rejects(() =>
    prisma.auditLog.delete({ where: { id: entry.id } }),
  );

  const unchanged = await prisma.auditLog.findUniqueOrThrow({
    where: { id: entry.id },
    select: { action: true, detail: true },
  });
  assert.equal(unchanged.action, "IMMUTABILITY_TEST");
  assert.deepEqual(unchanged.detail, { value: "original" });
});

test("only the System Administrator can issue password reset tokens", async () => {
  const target = await createFixtureUser({
    fullName: "Reset Token Target",
    username: "reset.token.target",
    roleName: "President's Office Staff",
    password: "Temp1234",
  });

  const denied = await post(
    `/api/users/${target.id}/password-reset-token`,
    {},
    managerCookie,
  );
  assert.equal(denied.status, 403);

  const admin = await createFixtureUser({
    fullName: "Reset Token Admin",
    username: "reset.token.admin",
    roleName: "System Administrator",
    password: "Temp1234",
  });
  const adminLogin = await post("/api/auth/login", {
    username: admin.username,
    password: "Temp1234",
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = sessionCookieFrom(adminLogin);
  assert.ok(adminCookie);

  const issued = await post(
    `/api/users/${target.id}/password-reset-token`,
    {},
    adminCookie,
  );
  assert.equal(issued.status, 200);
  const body = (await issued.json()) as {
    reset: { token: string; username: string };
  };
  assert.equal(body.reset.username, target.username);
  assert.ok(body.reset.token.length >= 40);
  assert.equal(
    await prisma.passwordResetToken.count({ where: { userId: target.id } }),
    1,
  );
});
