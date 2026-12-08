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

type FieldBody = {
  name: string;
  label: string;
  description?: string;
  type: string;
  options?: string[];
  required?: boolean;
  isActive?: boolean;
  orderNumber?: number;
};

const createdFieldIds: Record<string, string> = {};

async function createField(body: FieldBody) {
  const response = await request("/api/custom-fields", {
    method: "POST",
    cookie: presidentCookie,
    body,
  });
  assert.equal(response.status, 201, `create ${body.type} field`);
  const parsed = (await response.json()) as { field: { id: string } };
  createdFieldIds[body.name] = parsed.field.id;
  return parsed.field.id;
}

async function memberId() {
  return (
    await prisma.user.findUniqueOrThrow({
      where: { username: "fields.member" },
      select: { id: true },
    })
  ).id;
}

test("every registration field type can be configured", async () => {
  await createField({
    name: "bio",
    label: "Short biography",
    description: "Tell us about yourself in a few sentences.",
    type: "LONG_TEXT",
    required: true,
    isActive: true,
    orderNumber: 10,
  });
  await createField({
    name: "age",
    label: "Age",
    type: "NUMBER",
    required: false,
    isActive: true,
    orderNumber: 20,
  });
  await createField({
    name: "joinedOn",
    label: "Date joined",
    type: "DATE",
    required: false,
    isActive: true,
    orderNumber: 30,
  });
  await createField({
    name: "consent",
    label: "Do you consent to the code of conduct?",
    type: "RADIO",
    options: ["Yes", "No"],
    required: true,
    isActive: true,
    orderNumber: 40,
  });
  await createField({
    name: "interests",
    label: "Areas of interest",
    type: "CHECKBOXES",
    options: ["Music", "Sports"],
    required: false,
    isActive: true,
    orderNumber: 50,
  });
  await createField({
    name: "document",
    label: "Supporting document",
    type: "FILE_UPLOAD",
    required: false,
    isActive: true,
    orderNumber: 60,
  });

  const optionsOnText = await request("/api/custom-fields", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      name: "badOptions",
      label: "Bad options",
      type: "TEXT",
      options: ["one"],
      isActive: true,
    },
  });
  assert.equal(optionsOnText.status, 400);
  assert.equal(((await optionsOnText.json()) as { code: string }).code, "OPTIONS_NOT_ALLOWED");

  const missingOptions = await request("/api/custom-fields", {
    method: "POST",
    cookie: presidentCookie,
    body: {
      name: "badRadio",
      label: "Bad radio",
      type: "RADIO",
      options: [],
      isActive: true,
    },
  });
  assert.equal(missingOptions.status, 400);
  assert.equal(((await missingOptions.json()) as { code: string }).code, "OPTIONS_REQUIRED");
});

test("answers are validated per field type and files are stored", async () => {
  const fields = await request("/api/custom-fields/me", { cookie: memberCookie });
  assert.equal(fields.status, 200);
  const fieldsBody = (await fields.json()) as {
    fields: Array<{
      id: string;
      name: string;
      type: string;
      value: string | string[];
      file: { fileName: string } | null;
    }>;
  };
  const byName = new Map(fieldsBody.fields.map((field) => [field.name, field]));
  assert.equal(byName.get("bio")?.type, "LONG_TEXT");
  assert.equal(byName.get("age")?.type, "NUMBER");
  assert.equal(byName.get("joinedOn")?.type, "DATE");
  assert.equal(byName.get("consent")?.type, "RADIO");
  assert.deepEqual(byName.get("interests")?.value, []);
  assert.equal(byName.get("document")?.file, null);
  assert.ok(
    fieldsBody.fields.findIndex((field) => field.name === "bio") <
      fieldsBody.fields.findIndex((field) => field.name === "age"),
    "fields are ordered by orderNumber",
  );

  const baseAnswers = {
    [fieldId]: "North",
    [createdFieldIds.bio!]: "I enjoy community service.",
    [createdFieldIds.joinedOn!]: "2026-12-01",
    [createdFieldIds.consent!]: "Yes",
    [createdFieldIds.interests!]: "Music,Sports",
  };

  const invalidNumber = await request("/api/custom-fields/me/answers", {
    method: "PUT",
    cookie: memberCookie,
    body: { answers: { ...baseAnswers, [createdFieldIds.age!]: "not-a-number" } },
  });
  assert.equal(invalidNumber.status, 400);
  assert.equal(((await invalidNumber.json()) as { code: string }).code, "INVALID_ANSWER");

  const invalidDate = await request("/api/custom-fields/me/answers", {
    method: "PUT",
    cookie: memberCookie,
    body: { answers: { ...baseAnswers, [createdFieldIds.joinedOn!]: "not-a-date" } },
  });
  assert.equal(invalidDate.status, 400);

  const invalidRadio = await request("/api/custom-fields/me/answers", {
    method: "PUT",
    cookie: memberCookie,
    body: { answers: { ...baseAnswers, [createdFieldIds.consent!]: "Maybe" } },
  });
  assert.equal(invalidRadio.status, 400);

  const invalidCheckbox = await request("/api/custom-fields/me/answers", {
    method: "PUT",
    cookie: memberCookie,
    body: { answers: { ...baseAnswers, [createdFieldIds.interests!]: "Music,Games" } },
  });
  assert.equal(invalidCheckbox.status, 400);

  const fileContent = Buffer.from("hello attachment", "utf8").toString("base64");
  const saved = await request("/api/custom-fields/me/answers", {
    method: "PUT",
    cookie: memberCookie,
    body: {
      answers: { ...baseAnswers, [createdFieldIds.age!]: "42" },
      files: {
        [createdFieldIds.document!]: {
          fileName: "support.txt",
          mimeType: "text/plain",
          contentBase64: fileContent,
        },
      },
    },
  });
  assert.equal(saved.status, 200);

  const userId = await memberId();
  const checkboxAnswer = await prisma.customFieldAnswer.findUniqueOrThrow({
    where: {
      fieldId_userId: { fieldId: createdFieldIds.interests!, userId },
    },
    select: { value: true },
  });
  assert.equal(checkboxAnswer.value, "Music\u0001Sports");

  const fileAnswer = await prisma.customFieldAnswer.findUniqueOrThrow({
    where: {
      fieldId_userId: { fieldId: createdFieldIds.document!, userId },
    },
    select: { fileName: true, mimeType: true, size: true, data: true },
  });
  assert.equal(fileAnswer.fileName, "support.txt");
  assert.equal(fileAnswer.mimeType, "text/plain");
  assert.equal(fileAnswer.size, Buffer.byteLength("hello attachment"));
  assert.ok(fileAnswer.data);

  const refreshed = await request("/api/custom-fields/me", { cookie: memberCookie });
  const refreshedBody = (await refreshed.json()) as {
    fields: Array<{ name: string; value: string | string[]; file: { fileName: string } | null }>;
  };
  const refreshedByName = new Map(refreshedBody.fields.map((field) => [field.name, field]));
  assert.deepEqual(refreshedByName.get("interests")?.value, ["Music", "Sports"]);
  assert.equal(refreshedByName.get("document")?.file?.fileName, "support.txt");

  const download = await request(
    `/api/custom-fields/me/answers/${createdFieldIds.document!}/file`,
    { cookie: memberCookie },
  );
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "hello attachment");
});

test("fields with answers cannot be deleted but can be archived", async () => {
  const inUse = await request(`/api/custom-fields/${createdFieldIds.bio!}`, {
    method: "DELETE",
    cookie: presidentCookie,
  });
  assert.equal(inUse.status, 409);
  assert.equal(((await inUse.json()) as { code: string }).code, "FIELD_IN_USE");

  const archived = await request(`/api/custom-fields/${createdFieldIds.bio!}`, {
    method: "PATCH",
    cookie: presidentCookie,
    body: { isActive: false },
  });
  assert.equal(archived.status, 200);
  const archivedBody = (await archived.json()) as { field: { isActive: boolean } };
  assert.equal(archivedBody.field.isActive, false);

  const temporary = await createField({
    name: "temporaryField",
    label: "Temporary field",
    type: "TEXT",
    required: false,
    isActive: true,
    orderNumber: 90,
  });
  const deleted = await request(`/api/custom-fields/${temporary}`, {
    method: "DELETE",
    cookie: presidentCookie,
  });
  assert.equal(deleted.status, 200);
  const remaining = await prisma.registrationCustomField.findUnique({
    where: { id: temporary },
  });
  assert.equal(remaining, null);
});
