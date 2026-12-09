import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser, roleIdByName } from "./helpers/fixtures";
import { roleNames, type RoleName } from "./helpers/role-permissions";

/**
 * Phase 3 Req 9 — role-change authorization as *every* role.
 *
 * Only University President + President's Office Chairman may change roles;
 * every other role (and unauthenticated) is rejected; no accidental change;
 * confirmation + reason always required; immutable audit on success.
 */

const origin = "http://localhost:3000";
let server: Server | undefined;
let baseUrl: string;
const cookies = new Map<RoleName, string>();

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

async function currentRoleName(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { roles: { select: { role: { select: { name: true } } } } },
  });
  return user.roles[0]?.role.name ?? null;
}

async function freshTarget(suffix: string) {
  return createFixtureUser({
    fullName: `Role Change Target ${suffix}`,
    username: `phase3.target.${suffix}`,
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
}

const AUTHORIZERS: RoleName[] = [
  "University President",
  "President's Office Chairman",
];

before(async () => {
  await resetTestDatabase();
  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;

  for (const role of roleNames) {
    const key = `phase3.source.${role.toLowerCase().replaceAll(/[^a-z0-9]+/g, ".")}`;
    await createFixtureUser({
      fullName: `${role} Source`,
      username: key,
      roleName: role,
      password: "Temp1234",
    });
    cookies.set(role, await login(key));
  }
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

test("role change attempts by *every* seeded role: only University President + Chairman succeed", async () => {
  const roleId = await roleIdByName("Women Affairs");

  for (const role of roleNames) {
    const target = await freshTarget(role.toLowerCase().replaceAll(/[^a-z0-9]+/g, "."));
    const beforeRole = await currentRoleName(target.id);
    const response = await request(`/api/users/${target.id}/role`, {
      method: "PATCH",
      cookie: cookies.get(role)!,
      body: { roleId, confirm: true, reason: `Phase 3 per-role check: ${role}` },
    });
    const allowed = AUTHORIZERS.includes(role);
    if (allowed) {
      assert.equal(response.status, 200, `${role} may change roles; got ${response.status}`);
      assert.equal(await currentRoleName(target.id), "Women Affairs");
      const audit = await prisma.auditLog.findFirst({
        where: { action: "USER_ROLE_CHANGED", entityId: target.id },
      });
      assert.ok(audit, `${role} role change recorded in immutable audit`);
    } else {
      assert.equal(response.status, 403, `${role} must be rejected with 403; got ${response.status}`);
      assert.equal(await currentRoleName(target.id), beforeRole, `${role} caused no change`);
    }
    // authorized + unauthorized outcomes were verified above
  }
});

test("unauthenticated role-change attempts are rejected without changes", async () => {
  const target = await freshTarget("unauthenticated");
  const before = await currentRoleName(target.id);
  const roleId = await roleIdByName("Secretary");
  const response = await request(`/api/users/${target.id}/role`, {
    method: "PATCH",
    body: { roleId, confirm: true, reason: "forged" },
  });
  assert.ok([401, 403].includes(response.status), `unauthenticated rejected; got ${response.status}`);
  assert.equal(await currentRoleName(target.id), before);
});

test("every role-change attempt requires confirm=true + non-empty reason", async () => {
  for (const authorizer of AUTHORIZERS) {
    const target = await freshTarget(`validation.${authorizer.length}`);
    const roleId = await roleIdByName("Media and Communication");
    const cookie = cookies.get(authorizer)!;

    const noConfirm = await request(`/api/users/${target.id}/role`, {
      method: "PATCH", cookie, body: { roleId, confirm: false, reason: "x" },
    });
    assert.equal(noConfirm.status, 400, `${authorizer} confirm=false rejected`);

    const noReason = await request(`/api/users/${target.id}/role`, {
      method: "PATCH", cookie, body: { roleId, confirm: true, reason: "   " },
    });
    assert.equal(noReason.status, 400, `${authorizer} blank reason rejected`);

    const missingReason = await request(`/api/users/${target.id}/role`, {
      method: "PATCH", cookie, body: { roleId, confirm: true },
    });
    assert.equal(missingReason.status, 400, `${authorizer} missing reason rejected`);

    assert.equal(await currentRoleName(target.id), "Peace Values Education");
  }
});

test("role changes preserve immutable history; no user or audit records are removed", async () => {
  const auditCount = await prisma.auditLog.count();
  const userCount = await prisma.user.count();
  assert.ok(auditCount > 0);
  assert.ok(userCount > roleNames.length, "nothing was ever deleted");
  const totalRoleChanged = await prisma.auditLog.count({ where: { action: "USER_ROLE_CHANGED" } });
  assert.ok(totalRoleChanged >= 2, "authorized changes recorded"); // UP + Chairman above
  // Immutability trigger rejects mutation attempts (history stays append-only).
  const existing = await prisma.auditLog.findFirstOrThrow({ select: { id: true, action: true } });
  await assert.rejects(
    () => prisma.auditLog.update({ where: { id: existing.id }, data: { action: "TAMPERED" } }),
    /immutable/i,
  );
  await assert.rejects(
    () => prisma.auditLog.delete({ where: { id: existing.id } }),
    /immutable/i,
  );
  assert.equal(await prisma.auditLog.count(), auditCount, "rejection attempts added no logs");
});
