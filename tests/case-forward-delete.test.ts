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
let student: { id: string; studentId: string };
const cookies = new Map<string, string>();

async function request(path: string, options: { method?: string; body?: unknown; cookie?: string } = {}) {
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
  const response = await request("/api/auth/login", { method: "POST", body: { username, password: "Temp1234" } });
  assert.equal(response.status, 200, `login failed for ${username}`);
  const cookie = response.headers.getSetCookie().map((entry) => entry.split(";")[0]).find((entry) => entry.startsWith("dupfims_session="))!;
  cookies.set(username, cookie);
  return cookie;
}

async function api(username: string, path: string, options: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...options, cookie: cookies.get(username)! });
  const body = await response.json().catch(() => null);
  return { status: response.status, body: body as any };
}

before(async () => {
  await resetTestDatabase();
  campusA = await prisma.campus.create({ data: { code: "FWDA", name: "Forward Campus" }, select: { id: true, code: true } });
  student = await prisma.student.create({
    data: {
      studentId: "FWD-STU-1", fullName: "Forward Student", sex: "FEMALE",
      department: "Law", program: "LLB", batch: "2026", academicYear: "2026/2027",
      yearOfStudy: 1, block: "A", dormitory: "Dorm A", room: "1", campusId: campusA.id,
    },
    select: { id: true, studentId: true },
  });

  const fixtures: Array<[string, string]> = [
    ["fp.pfp", "Peace Forum President"],
    ["fp.secretary", "Secretary"],
    ["fp.women", "Women Affairs"],
    ["fp.up", "University President"],
    ["fp.uvp1", "University Vice President"],
    ["fp.uvp2", "University Vice President"],
    ["fp.staff", "President's Office Staff"],
    ["fp.admin", "System Administrator"],
  ];
  for (const [username, roleName] of fixtures) {
    await createFixtureUser({ fullName: username, username, roleName, password: "Temp1234" });
  }

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  for (const [username] of fixtures) await login(username);
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

async function createCase() {
  const created = await api("fp.pfp", "/api/cases", {
    method: "POST",
    body: {
      studentId: student.studentId,
      campusId: campusA.id,
      caseType: "Conduct",
      description: "Forwarding and deletion test case.",
      incidentDate: new Date().toISOString().slice(0, 10),
      location: "Main Hall",
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return created.body.case.id as string;
}

test("only the Peace Forum President can forward a case, and only to the University President or Vice Presidents", async () => {
  const caseId = await createCase();

  const up = await prisma.user.findUniqueOrThrow({ where: { username: "fp.up" }, select: { id: true } });
  const uvp1 = await prisma.user.findUniqueOrThrow({ where: { username: "fp.uvp1" }, select: { id: true } });
  const women = await prisma.user.findUniqueOrThrow({ where: { username: "fp.women" }, select: { id: true } });

  for (const username of ["fp.secretary", "fp.women", "fp.up", "fp.uvp1", "fp.admin"]) {
    const denied = await api(username, `/api/cases/${caseId}/forward`, { method: "POST", body: { recipientIds: [up.id] } });
    assert.equal(denied.status, 403, `${username} cannot forward`);
  }

  const invalidRecipient = await api("fp.pfp", `/api/cases/${caseId}/forward`, { method: "POST", body: { recipientIds: [women.id] } });
  assert.equal(invalidRecipient.status, 400, "only University President / Vice Presidents are valid recipients");

  const forwarded = await api("fp.pfp", `/api/cases/${caseId}/forward`, {
    method: "POST",
    body: { recipientIds: [up.id, uvp1.id], note: "Please review this conduct case." },
  });
  assert.equal(forwarded.status, 200, JSON.stringify(forwarded.body));
  assert.deepEqual([...forwarded.body.forwarded].sort(), [up.id, uvp1.id].sort());
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "DISCIPLINARY_CASE_CASE_FORWARDED", entityId: caseId } }));
  assert.ok(await prisma.notification.findFirst({ where: { recipientId: up.id, title: "Disciplinary case forwarded" } }));
});

test("forwarded recipients can open the case and see it on their page; other users still cannot", async () => {
  const caseId = await createCase();
  const up = await prisma.user.findUniqueOrThrow({ where: { username: "fp.up" }, select: { id: true } });
  const uvp1 = await prisma.user.findUniqueOrThrow({ where: { username: "fp.uvp1" }, select: { id: true } });
  const forwarded = await api("fp.pfp", `/api/cases/${caseId}/forward`, { method: "POST", body: { recipientIds: [up.id, uvp1.id] } });
  assert.equal(forwarded.status, 200);

  for (const username of ["fp.up", "fp.uvp1"]) {
    const detail = await api(username, `/api/cases/${caseId}`);
    assert.equal(detail.status, 200, `${username} can open the forwarded case`);
    const list = await api(username, "/api/cases/forwarded");
    assert.equal(list.status, 200);
    assert.ok((list.body.forwards as Array<{ case: { id: string } }>).some((forward) => forward.case.id === caseId), `${username} sees it on the forwarded page`);
    const forward = await prisma.caseForward.findFirstOrThrow({ where: { caseId, recipientId: (await prisma.user.findUniqueOrThrow({ where: { username }, select: { id: true } })).id } });
    assert.ok(forward.readAt, `${username} forward marked viewed after opening`);
  }

  const notForwarded = await api("fp.uvp2", `/api/cases/${caseId}`);
  assert.equal(notForwarded.status, 403, "a Vice President who was not forwarded cannot open the case");
  assert.equal((await api("fp.staff", `/api/cases/${caseId}`)).status, 403);
  assert.equal((await api("fp.admin", `/api/cases/${caseId}`)).status, 403);
  assert.equal((await api("fp.uvp2", "/api/cases/forwarded")).status, 200);
});

test("only the Peace Forum President can delete a case, a reason is required, and records are preserved", async () => {
  const caseId = await createCase();
  const studentCount = await prisma.student.count();

  for (const username of ["fp.secretary", "fp.women", "fp.up", "fp.uvp1", "fp.admin"]) {
    const denied = await api(username, `/api/cases/${caseId}`, { method: "DELETE", body: { reason: "unauthorized attempt" } });
    assert.equal(denied.status, 403, `${username} cannot delete`);
  }

  const noReason = await api("fp.pfp", `/api/cases/${caseId}`, { method: "DELETE", body: { reason: "x" } });
  assert.equal(noReason.status, 400, "a real reason is required");

  const deleted = await api("fp.pfp", `/api/cases/${caseId}`, { method: "DELETE", body: { reason: "Duplicate entry, retained for audit." } });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));

  assert.equal((await api("fp.pfp", `/api/cases/${caseId}`)).status, 404, "deleted case is no longer readable");
  const list = await api("fp.pfp", "/api/cases?pageSize=100");
  assert.ok(!(list.body.cases as Array<{ id: string }>).some((item) => item.id === caseId));
  assert.ok(await prisma.disciplinaryCase.findUnique({ where: { id: caseId } }), "the row is preserved (soft delete)");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "DISCIPLINARY_CASE_CASE_DELETED", entityId: caseId } }));
  assert.equal(await prisma.student.count(), studentCount, "no student record was deleted");
});
