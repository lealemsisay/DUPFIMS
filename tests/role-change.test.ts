import "./setup-env";
/* eslint-disable @typescript-eslint/no-explicit-any -- API payloads in integration tests are intentionally loosely typed. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser, roleIdByName } from "./helpers/fixtures";

const origin = "http://localhost:3000";
let server: Server | undefined;
let baseUrl: string;

let target: { id: string; username: string };

let uniPresidentCookie: string;
let chairmanCookie: string;
let sysAdminCookie: string;
let pfPresidentCookie: string;
let pfVpCookie: string;
let secretaryCookie: string;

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

before(async () => {
  await resetTestDatabase();

  const uniPresident = await createFixtureUser({
    fullName: "University President",
    username: "role.uni",
    roleName: "University President",
    password: "Temp1234",
  });
  const chairman = await createFixtureUser({
    fullName: "Office Chairman",
    username: "role.chairman",
    roleName: "President's Office Chairman",
    password: "Temp1234",
  });
  const sysAdmin = await createFixtureUser({
    fullName: "System Administrator",
    username: "role.admin",
    roleName: "System Administrator",
    password: "Temp1234",
  });
  const pfPresident = await createFixtureUser({
    fullName: "PF President",
    username: "role.pfp",
    roleName: "Peace Forum President",
    password: "Temp1234",
  });
  const pfVp = await createFixtureUser({
    fullName: "PF VP",
    username: "role.pfvp",
    roleName: "Peace Forum Vice President",
    password: "Temp1234",
  });
  const secretary = await createFixtureUser({
    fullName: "Secretary",
    username: "role.secretary",
    roleName: "Secretary",
    password: "Temp1234",
  });
  target = await createFixtureUser({
    fullName: "Target Member",
    username: "role.target",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;

  uniPresidentCookie = await login(uniPresident.username);
  chairmanCookie = await login(chairman.username);
  sysAdminCookie = await login(sysAdmin.username);
  pfPresidentCookie = await login(pfPresident.username);
  pfVpCookie = await login(pfVp.username);
  secretaryCookie = await login(secretary.username);
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

async function currentRoleName(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { roles: { select: { role: { select: { name: true } } } } },
  });
  return user.roles[0]?.role.name ?? null;
}

test("only University President or President's Office Chairman can change a role", async () => {
  const roleId = await roleIdByName("Women Affairs");
  const body = { roleId, confirm: true, reason: "Reassign responsibilities." };

  // Unauthorized roles are rejected and make no change.
  for (const cookie of [
    sysAdminCookie,
    pfPresidentCookie,
    pfVpCookie,
    secretaryCookie,
  ]) {
    const denied = await request(`/api/users/${target.id}/role`, {
      method: "PATCH",
      cookie,
      body,
    });
    assert.equal(denied.status, 403, "non-authorized role cannot change roles");
  }
  assert.equal(await currentRoleName(target.id), "Peace Values Education");

  // University President can change the role with confirmation + reason.
  const changed = await request(`/api/users/${target.id}/role`, {
    method: "PATCH",
    cookie: uniPresidentCookie,
    body,
  });
  assert.equal(changed.status, 200);
  assert.equal(await currentRoleName(target.id), "Women Affairs");

  const audit = await prisma.auditLog.findFirst({
    where: { action: "USER_ROLE_CHANGED", entityId: target.id },
    orderBy: { createdAt: "desc" },
  });
  assert.ok(audit, "role change is audited");
  const detail = (audit.detail ?? {}) as any;
  assert.equal(detail.newRole, "Women Affairs");
  assert.ok(detail.previousRoles.includes("Peace Values Education"));
  assert.equal(detail.reason, "Reassign responsibilities.");
  assert.equal(detail.previousRole, "Peace Values Education");
  // actor is recorded
  const uni = await prisma.user.findUniqueOrThrow({
    where: { username: "role.uni" },
    select: { id: true },
  });
  assert.equal(audit.actorId, uni.id);
});

test("President's Office Chairman can change a role", async () => {
  const roleId = await roleIdByName("Peace Values Education");
  const response = await request(`/api/users/${target.id}/role`, {
    method: "PATCH",
    cookie: chairmanCookie,
    body: { roleId, confirm: true, reason: "Restore original assignment." },
  });
  assert.equal(response.status, 200);
  assert.equal(await currentRoleName(target.id), "Peace Values Education");
});

test("confirmation and a non-empty reason are required", async () => {
  const roleId = await roleIdByName("Women Affairs");

  const noConfirm = await request(`/api/users/${target.id}/role`, {
    method: "PATCH",
    cookie: uniPresidentCookie,
    body: { roleId, confirm: false, reason: "x" },
  });
  assert.equal(noConfirm.status, 400);

  const noReason = await request(`/api/users/${target.id}/role`, {
    method: "PATCH",
    cookie: uniPresidentCookie,
    body: { roleId, confirm: true, reason: "   " },
  });
  assert.equal(noReason.status, 400);

  const missingReason = await request(`/api/users/${target.id}/role`, {
    method: "PATCH",
    cookie: uniPresidentCookie,
    body: { roleId, confirm: true },
  });
  assert.equal(missingReason.status, 400);

  // no change happened
  assert.equal(await currentRoleName(target.id), "Peace Values Education");
});
