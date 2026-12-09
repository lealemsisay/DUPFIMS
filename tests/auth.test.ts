import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import {
  decideRequest,
  submitAccountRequest,
} from "../backend/users/account-request-service";
import { renameManagedUser } from "../backend/users/user-service";
import {
  changeUserStatus,
  LOGIN_LOCKOUT_THRESHOLD,
} from "../backend/users/user-repository";
import { resetTestDatabase } from "./helpers/test-db";
import {
  createFixtureUser,
  provisionLeadershipUser,
  roleIdByName,
  userIdByUsername,
} from "./helpers/fixtures";
import { hashPassword, verifyPassword } from "../src/lib/password";
import { issuePasswordResetToken } from "../backend/users/password-reset-service";

const origin = "http://localhost:3000";

let server: Server | undefined;
let baseUrl: string;
let presidentId: string;
let universityPresidentId: string;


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

function sessionCookieFrom(response: Response) {
  const setCookie = response.headers.getSetCookie();
  return setCookie
    .map((entry) => entry.split(";")[0])
    .find((entry) => entry.startsWith("dupfims_session="));
}

async function submitRequest(
  username: string,
  requesterRole: "Peace Forum President",
) {
  return submitAccountRequest(presidentId, requesterRole, {
    fullName: `Requested ${username}`,
    username,
    email: `${username}@test.local`,
    phoneNumber: null,
    password: "Secret99",
    roleId: await roleIdByName("President's Representative"),
    campusId: null,
    organizationalUnitId: null,
    mustChangePassword: true,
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
  universityPresidentId = (
    await provisionLeadershipUser({
      fullName: "University President",
      username: "universitypresident",
      email: "universitypresident@test.local",
      roleName: "University President",
    })
  ).id;
  const approved = await submitRequest("approvedlogin", "Peace Forum President");
  await decideRequest(approved.id, universityPresidentId, true, {
    decision: "APPROVED",
    reason: "Approved for login verification.",
  });
  const rejected = await submitRequest("rejectedlogin", "Peace Forum President");
  await decideRequest(rejected.id, universityPresidentId, true, {
    decision: "REJECTED",
    reason: "Not needed.",
  });
  await submitRequest("pendinglogin", "Peace Forum President");

  await prisma.user.create({
    data: {
      username: "inactiveuser",
      email: "inactiveuser@test.local",
      fullName: "Inactive User",
      passwordHash: await hashPassword("Temp1234"),
      status: "INACTIVE",
      mustChangePassword: false,
    },
    select: { id: true },
  });

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

test("login requests without an allowed origin are rejected", async () => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "approvedlogin", password: "Secret99" }),
  });
  assert.equal(response.status, 403);
});

test("an approved account can log in and is redirected to change its password", async () => {
  const response = await post("/api/auth/login", {
    username: "approvedlogin",
    password: "Secret99",
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as { ok: boolean; redirectTo: string };
  assert.equal(body.ok, true);
  assert.equal(body.redirectTo, "/change-password");

  const cookie = sessionCookieFrom(response);
  assert.ok(cookie, "a session cookie must be issued");

  const session = await get("/api/auth/session", cookie);
  assert.equal(session.status, 200);
  const sessionBody = (await session.json()) as {
    user: { username: string; mustChangePassword: boolean };
  };
  assert.equal(sessionBody.user.username, "approvedlogin");
  assert.equal(sessionBody.user.mustChangePassword, true);
});

test("an account whose request is still pending cannot log in", async () => {
  const response = await post("/api/auth/login", {
    username: "pendinglogin",
    password: "Secret99",
  });
  assert.equal(response.status, 401);
});

test("an account whose request was rejected cannot log in", async () => {
  const response = await post("/api/auth/login", {
    username: "rejectedlogin",
    password: "Secret99",
  });
  assert.equal(response.status, 401);
});

test("an incorrect password cannot log in", async () => {
  const response = await post("/api/auth/login", {
    username: "approvedlogin",
    password: "WrongPass1",
  });
  assert.equal(response.status, 401);
});

test("an inactive account cannot log in", async () => {
  const response = await post("/api/auth/login", {
    username: "inactiveuser",
    password: "Temp1234",
  });
  assert.equal(response.status, 401);
});

test("requests without a session cannot access protected endpoints", async () => {
  const response = await get("/api/auth/session");
  assert.equal(response.status, 401);
});

test("a renamed account logs in with its new username", async () => {
  const admin = await prisma.user.findFirstOrThrow({
    where: { roles: { some: { role: { name: "System Administrator" } } } },
    select: { id: true },
  });
  await renameManagedUser(admin.id, presidentId, "System Administrator", {
    username: "president.renamed",
  });

  const response = await post("/api/auth/login", {
    username: "president.renamed",
    password: "Temp1234",
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    ok: boolean;
    redirectTo: string;
  };
  assert.equal(body.ok, true);
  assert.equal(body.redirectTo, "/change-password");
});

test("a normal logout revokes only the current session", async () => {
  const user = await createFixtureUser({
    fullName: "Session User",
    username: "sessionuser",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
  const first = await post("/api/auth/login", {
    username: user.username,
    password: "Temp1234",
  });
  const second = await post("/api/auth/login", {
    username: user.username,
    password: "Temp1234",
  });
  const firstCookie = sessionCookieFrom(first);
  const secondCookie = sessionCookieFrom(second);
  assert.ok(firstCookie);
  assert.ok(secondCookie);
  assert.equal(
    await prisma.userSession.count({ where: { userId: user.id } }),
    2,
  );

  const logout = await post("/api/auth/logout", {}, firstCookie);
  assert.equal(logout.status, 200);

  assert.equal((await get("/api/auth/session", firstCookie)).status, 401);
  assert.equal((await get("/api/auth/session", secondCookie)).status, 200);
  assert.equal(
    await prisma.userSession.count({ where: { userId: user.id } }),
    1,
  );
});

test("logout-all revokes every session and records an audit entry", async () => {
  const user = await createFixtureUser({
    fullName: "Logout All User",
    username: "logoutalluser",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
  const first = await post("/api/auth/login", {
    username: user.username,
    password: "Temp1234",
  });
  const second = await post("/api/auth/login", {
    username: user.username,
    password: "Temp1234",
  });
  const firstCookie = sessionCookieFrom(first);
  const secondCookie = sessionCookieFrom(second);
  assert.ok(firstCookie);
  assert.ok(secondCookie);

  const response = await post("/api/auth/logout-all", {}, firstCookie);
  assert.equal(response.status, 200);
  const body = (await response.json()) as { ok: boolean; revokedSessions: number };
  assert.equal(body.ok, true);
  assert.equal(body.revokedSessions, 2);

  assert.equal((await get("/api/auth/session", firstCookie)).status, 401);
  assert.equal((await get("/api/auth/session", secondCookie)).status, 401);
  assert.equal(
    await prisma.userSession.count({ where: { userId: user.id } }),
    0,
  );
  const audit = await prisma.auditLog.findFirst({
    where: {
      actorId: user.id,
      action: "USER_LOGGED_OUT_ALL_DEVICES",
      entityId: user.id,
    },
    select: { detail: true },
  });
  assert.ok(audit);
  assert.deepEqual(audit?.detail, { revokedSessions: 2 });
});

test("expired sessions are rejected and deleted", async () => {
  const user = await createFixtureUser({
    fullName: "Expired Session User",
    username: "expireduser",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
  const login = await post("/api/auth/login", {
    username: user.username,
    password: "Temp1234",
  });
  const cookie = sessionCookieFrom(login);
  assert.ok(cookie);

  const session = await prisma.userSession.findFirstOrThrow({
    where: { userId: user.id },
    select: { id: true },
  });
  await prisma.userSession.update({
    where: { id: session.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });

  const response = await get("/api/auth/session", cookie);
  assert.equal(response.status, 401);
  assert.equal(
    await prisma.userSession.count({ where: { userId: user.id } }),
    0,
  );
});

test("suspending an account revokes its sessions and reactivation restores login", async () => {
  const user = await createFixtureUser({
    fullName: "Suspend User",
    username: "suspenduser",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
  const login = await post("/api/auth/login", {
    username: user.username,
    password: "Temp1234",
  });
  const cookie = sessionCookieFrom(login);
  assert.ok(cookie);
  const admin = await prisma.user.findFirstOrThrow({
    where: { roles: { some: { role: { name: "System Administrator" } } } },
    select: { id: true },
  });

  await changeUserStatus(admin.id, user.id, "SUSPENDED");
  assert.equal((await get("/api/auth/session", cookie)).status, 401);
  assert.equal(
    await prisma.userSession.count({ where: { userId: user.id } }),
    0,
  );

  await changeUserStatus(admin.id, user.id, "ACTIVE");
  const relogin = await post("/api/auth/login", {
    username: user.username,
    password: "Temp1234",
  });
  assert.equal(relogin.status, 200);
});

test("repeated failed logins temporarily lock an account and a later login clears it", async () => {
  const user = await createFixtureUser({
    fullName: "Lockout User",
    username: "lockout.user",
    roleName: "Women Affairs",
    password: "Secret99",
  });

  for (let attempt = 1; attempt <= LOGIN_LOCKOUT_THRESHOLD; attempt += 1) {
    const wrong = await post("/api/auth/login", {
      username: user.username,
      password: "Wrong999",
    });
    assert.equal(wrong.status, attempt === LOGIN_LOCKOUT_THRESHOLD ? 423 : 401);
  }

  const locked = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { status: true, failedLoginAttempts: true, lockedUntil: true },
  });
  assert.equal(locked.status, "LOCKED");
  assert.equal(locked.failedLoginAttempts, 0);
  assert.ok(locked.lockedUntil);

  const blocked = await post("/api/auth/login", {
    username: user.username,
    password: "Secret99",
  });
  assert.equal(blocked.status, 423);
  assert.equal(
    await prisma.userSession.count({ where: { userId: user.id } }),
    0,
  );

  await prisma.user.update({
    where: { id: user.id },
    data: { lockedUntil: new Date(Date.now() - 1_000) },
  });
  const unlocked = await post("/api/auth/login", {
    username: user.username,
    password: "Secret99",
  });
  assert.equal(unlocked.status, 200);

  const cleared = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { status: true, failedLoginAttempts: true, lockedUntil: true },
  });
  assert.equal(cleared.status, "ACTIVE");
  assert.equal(cleared.failedLoginAttempts, 0);
  assert.equal(cleared.lockedUntil, null);

  const lockAudit = await prisma.auditLog.findFirst({
    where: { action: "ACCOUNT_LOCKED", entityId: user.id },
  });
  assert.ok(lockAudit);
  const unlockAudit = await prisma.auditLog.findFirst({
    where: { action: "ACCOUNT_UNLOCKED", entityId: user.id },
  });
  assert.ok(unlockAudit);
});

test("an admin-issued reset token changes the password once and revokes sessions", async () => {
  const user = await createFixtureUser({
    fullName: "Reset User",
    username: "resetuser",
    roleName: "Peace Values Education",
    password: "Original99",
  });
  await prisma.userSession.create({
    data: {
      userId: user.id,
      tokenHash: `reset-test-session-${user.id}`,
      expiresAt: new Date(Date.now() + 60_000),
    },
  });

  const issued = await issuePasswordResetToken(
    await userIdByUsername("systemadmin"),
    user.id,
  );
  const redeemed = await post("/api/auth/reset-password", {
    token: issued.token,
    password: "Changed99",
  });
  assert.equal(redeemed.status, 200);

  const updated = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { passwordHash: true, mustChangePassword: true },
  });
  assert.ok(await verifyPassword("Changed99", updated.passwordHash));
  assert.equal(updated.mustChangePassword, true);
  assert.equal(await prisma.userSession.count({ where: { userId: user.id } }), 0);

  const reused = await post("/api/auth/reset-password", {
    token: issued.token,
    password: "Again999",
  });
  assert.equal(reused.status, 400);
});



