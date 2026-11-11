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
import { resetTestDatabase } from "./helpers/test-db";
import {
  createFixtureUser,
  provisionLeadershipUser,
  roleIdByName,
} from "./helpers/fixtures";
import { hashPassword } from "../src/lib/password";

const origin = "http://localhost:3000";

let server: Server | undefined;
let baseUrl: string;
let presidentId: string;
let requesterId: string;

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
  requesterRole: "Peace Forum Vice President",
) {
  return submitAccountRequest(requesterId, requesterRole, {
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
  requesterId = (
    await createFixtureUser({
      fullName: "Peace Forum Vice President",
      username: "pfvp",
      roleName: "Peace Forum Vice President",
      password: "Temp1234",
    })
  ).id;

  const approved = await submitRequest("approvedlogin", "Peace Forum Vice President");
  await decideRequest(approved.id, presidentId, true, {
    decision: "APPROVED",
    reason: "Approved for login verification.",
  });
  const rejected = await submitRequest("rejectedlogin", "Peace Forum Vice President");
  await decideRequest(rejected.id, presidentId, true, {
    decision: "REJECTED",
    reason: "Not needed.",
  });
  await submitRequest("pendinglogin", "Peace Forum Vice President");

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
