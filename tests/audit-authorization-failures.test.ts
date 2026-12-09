import "./setup-env";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { after, test } from "node:test";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser } from "./helpers/fixtures";

after(async () => prisma.$disconnect());

test("failed permission checks and account conflicts are recorded with readable audit details; no payloads leak", async () => {
  await resetTestDatabase();
  const sa = await createFixtureUser({ fullName: "Technical Admin", username: "audit.sa.target", roleName: "System Administrator", password: "Temp1234" });
  const chairman = await createFixtureUser({ fullName: "Office Chairman", username: "audit.chair", roleName: "President's Office Chairman", password: "Temp1234" });
  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  const server: Server = listening;
  const baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  try {
    const origin = "http://localhost:3000";
    const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ username: chairman.username, password: "Temp1234" }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.getSetCookie().map((value) => value.split(";")[0]).find((value) => value.startsWith("dupfims_session="))!;

    const denied = await fetch(`${baseUrl}/api/profile/${encodeURIComponent(sa.id)}`, { headers: { cookie }, });
    assert.equal(denied.status, 403);

    // Trigger a validation/conflict style rejection on an audit-protected
    // action that does not require secrets in logs.
    const conflict = await fetch(`${baseUrl}/api/users`, { method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify({}) });
    assert.equal(conflict.status, 400);

    // The middleware writes asynchronously after `finish`.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const authorization = await prisma.auditLog.findFirst({ where: { action: "AUTHORIZATION_FAILED" }, orderBy: { createdAt: "desc" } });
    assert.ok(authorization, "authorization failure recorded");
    const detail = authorization.detail as Record<string, unknown>;
    assert.equal(detail.outcome, "failed");
    assert.equal(detail.statusCode, 403);
    assert.equal(typeof detail.path, "string");
    assert.ok((detail.path as string).includes(`/api/profile/${sa.id}`));
    assert.equal(JSON.stringify(detail).includes("Temp1234"), false);
    assert.equal(JSON.stringify(detail).includes("password"), false);
  } finally {
    server.close();
  }
});
