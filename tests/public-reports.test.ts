import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser } from "./helpers/fixtures";

let server: Server | undefined;
let baseUrl: string;

async function publicRequest(path: string, options: {
  method?: string;
  body?: unknown;
  origin?: string;
} = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "content-type": "application/json",
      origin: options.origin ?? "http://localhost:3000",
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

before(async () => {
  await resetTestDatabase();
  // Public report submissions notify the Peace Forum executives, so create the
  // three recipient accounts before the tests submit reports.
  await createFixtureUser({
    fullName: "Peace Forum President",
    username: "peaceforum.president",
    roleName: "Peace Forum President",
    password: "Temp1234",
  });
  await createFixtureUser({
    fullName: "Peace Forum Vice President",
    username: "peaceforum.vicepresident",
    roleName: "Peace Forum Vice President",
    password: "Temp1234",
  });
  await createFixtureUser({
    fullName: "Peace Forum Secretary",
    username: "peaceforum.secretary",
    roleName: "Secretary",
    password: "Temp1234",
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

test("public can submit a new report without authentication", async () => {
  const response = await publicRequest("/api/reports", {
    method: "POST",
    body: {
      studentId: "DUP-2024-001",
      fullName: "Test Student",
      problemDescription: "Test problem description for report submission.",
    },
    origin: "http://localhost:3000",
  });

  assert.equal(response.status, 201);
  const body = JSON.parse(await response.text()) as { report: { referenceNumber: string; id: string } };
  assert.ok(body.report.referenceNumber);
  assert.ok(body.report.id);

  // Verify report is in database
  const report = await prisma.publicReport.findUnique({
    where: { id: body.report.id },
  });
  assert.ok(report);
  assert.equal(report?.studentId, "DUP-2024-001");
  assert.equal(report?.fullName, "Test Student");
  assert.equal(report?.status, "PENDING");
  assert.ok(report?.referenceNumber);
});

test("public report submission enqueues notifications", async () => {
  // Submit report
  const submitResponse = await publicRequest("/api/reports", {
    method: "POST",
    body: {
      studentId: "DUP-2024-002",
      fullName: "Notification Test Student",
      problemDescription: "Testing notification enqueue for public report.",
    },
  });

  assert.equal(submitResponse.status, 201);
  const submitBody = (await submitResponse.json()) as { report: { referenceNumber: string } };
  const referenceNumber = submitBody.report.referenceNumber;

  // Verify notifications were enqueued to President, VP, Secretary
  const notifications = await prisma.notificationOutbox.findMany({
    where: {
      dedupeKey: {
        contains: `report_submitted_${referenceNumber}`,
      },
    },
  });

  assert.ok(notifications.length >= 3, `Expected at least 3 notifications, got ${notifications.length}`);
  
  // Verify notification recipients are President, VP, Secretary
  const recipientIds = notifications.map((n) => n.recipientId);
  const president = await prisma.user.findUnique({
    where: { username: "peaceforum.president" },
    select: { id: true },
  });
  const vp = await prisma.user.findUnique({
    where: { username: "peaceforum.vicepresident" },
    select: { id: true },
  });
  const secretary = await prisma.user.findUnique({
    where: { username: "peaceforum.secretary" },
    select: { id: true },
  });

  assert.ok(president && recipientIds.includes(president.id), "President should receive notification");
  assert.ok(vp && recipientIds.includes(vp.id), "Vice President should receive notification");
  assert.ok(secretary && recipientIds.includes(secretary.id), "Secretary should receive notification");
});

test("public report submission with missing required fields returns error", async () => {
  const response = await publicRequest("/api/reports", {
    method: "POST",
    body: {
      studentId: "DUP-2024-003",
      // Missing fullName and problemDescription
    },
  });

  // Should fail validation
  assert.ok(response.status >= 400);
});