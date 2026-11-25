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
let presidentCookie: string;
let memberCookie: string;
let fieldId: string;

async function request(path: string, options: {
  method?: string;
  body?: unknown;
  cookie?: string;
} = {}) {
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
  assert.equal(response.status, 200);
  const cookie = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .find((entry) => entry.startsWith("dupfims_session="));
  assert.ok(cookie);
  return cookie;
}

before(async () => {
  await resetTestDatabase();
  const president = await createFixtureUser({
    fullName: "Fields President",
    username: "fields.president",
    roleName: "Peace Forum President",
    password: "Temp1234",
  });
  const member = await createFixtureUser({
    fullName: "Fields Member",
    username: "fields.member",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  presidentCookie = await login(president.username);
  memberCookie = await login(member.username);
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

test("only authorized officers can manage registration fields", async () => {
  const denied = await request("/api/custom-fields", {
    method: "POST",
    cookie: memberCookie,
    body: { name: "region", label: "Region", type: "TEXT", required: true, isActive: true },
  });
  assert.equal(denied.status, 403);

  const created = await request("/api/custom-fields", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      name: "dispatchRegion",
      label: "Dispatch region",
      type: "SELECT",
      options: ["North", "South"],
      required: true,
      isActive: true,
    },
  });
  assert.equal(created.status, 201);
  const body = (await created.json()) as { field: { id: string } };
  fieldId = body.field.id;
  assert.ok(fieldId);
});

test("required registration fields block dashboard data until answered", async () => {
  const blocked = await request("/api/notifications", { cookie: memberCookie });
  assert.equal(blocked.status, 403);
  const blockedBody = (await blocked.json()) as { code: string };
  assert.equal(blockedBody.code, "CUSTOM_FIELDS_REQUIRED");

  const fields = await request("/api/custom-fields/me", { cookie: memberCookie });
  assert.equal(fields.status, 200);
  const fieldsBody = (await fields.json()) as {
    fields: Array<{ id: string; value: string }>;
  };
  assert.equal(fieldsBody.fields.length, 1);
  assert.equal(fieldsBody.fields[0]?.value, "");

  const session = await request("/api/auth/session", { cookie: memberCookie });
  const sessionBody = (await session.json()) as {
    user: { customFieldsPending: boolean };
  };
  assert.equal(sessionBody.user.customFieldsPending, true);

  const invalid = await request("/api/custom-fields/me/answers", {
    method: "PUT",
    cookie: memberCookie,
    body: { answers: { [fieldId]: "West" } },
  });
  assert.equal(invalid.status, 400);

  const saved = await request("/api/custom-fields/me/answers", {
    method: "PUT",
    cookie: memberCookie,
    body: { answers: { [fieldId]: "North" } },
  });
  assert.equal(saved.status, 200);
  const savedBody = (await saved.json()) as { pending: boolean; redirectTo: string };
  assert.equal(savedBody.pending, false);
  assert.equal(savedBody.redirectTo, "/dashboard");

  const allowed = await request("/api/notifications", { cookie: memberCookie });
  assert.equal(allowed.status, 200);

  const answer = await prisma.customFieldAnswer.findUniqueOrThrow({
    where: { fieldId_userId: { fieldId, userId: (await prisma.user.findUniqueOrThrow({
      where: { username: "fields.member" },
      select: { id: true },
    })).id } },
    select: { value: true },
  });
  assert.equal(answer.value, "North");
});
