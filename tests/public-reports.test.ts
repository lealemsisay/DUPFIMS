import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";

async function publicRequest(path: string, options: {
  method?: string;
  body?: unknown;
  origin?: string;
} = {}) {
  const baseOrigin = options.origin ?? "http://localhost:3000";
  return fetch(`${baseOrigin}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "content-type": "application/json",
      ...(options.origin ? { origin: options.origin } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

before(async () => {
  await resetTestDatabase();
});

after(async () => {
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

  // Log the full response for debugging
  console.log("Status:", response.status);
  console.log("Headers:", Object.fromEntries(response.headers.entries()));
  const bodyText = await response.text();
  console.log("Body:", bodyText);
  
  assert.equal(response.status, 201);
  const body = (await response.json()) as { report: { referenceNumber: string; id: string } };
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