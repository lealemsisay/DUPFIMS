import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import test, { after, before } from "node:test";

process.env.USE_MOCK_DB = "true";
Reflect.set(process.env, "NODE_ENV", "test");
process.env.DEMO_ACTOR_PASSWORD = "TestPassword123!";
process.env.DEMO_PRESIDENT_PASSWORD = "TestPassword123!";
process.env.DEMO_ADMIN_PASSWORD = "TestPassword123!";
process.env.DEMO_SECRETARY_PASSWORD = "TestPassword123!";

let server: Server;
let baseUrl = "";

async function loginAs(username: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://localhost:3000",
    },
    body: JSON.stringify({ username, password: "TestPassword123!" }),
  });
  assert.equal(response.status, 200, `Login for ${username} failed`);
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie);
  return setCookie.split(";")[0]!;
}

before(async () => {
  const { app } = await import("../backend/server");
  await new Promise<void>((resolveStart) => {
    server = app.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolveStart();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test("Notifications can be marked read individually or all at once via read-all", async () => {
  const { prisma } = await import("../backend/prisma");
  const president = await prisma.user.findUniqueOrThrow({ where: { username: "president" } });

  const createdIds: string[] = [];
  for (let i = 1; i <= 5; i += 1) {
    const row = await prisma.notification.create({
      data: {
        outboxKey: `mark-read-test-${Date.now()}-${i}`,
        recipientId: president.id,
        title: `Test notification ${i}`,
        message: `Body ${i}`,
      },
    });
    createdIds.push(row.id);
  }

  const cookie = await loginAs("president");

  // Mark one notification as read
  const singleRes = await fetch(`${baseUrl}/api/notifications/${createdIds[0]}/read`, {
    method: "PATCH",
    headers: {
      Cookie: cookie,
      Origin: "http://localhost:3000",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ read: true }),
  });
  assert.equal(singleRes.status, 200);

  const afterSingle = await prisma.notification.findUniqueOrThrow({ where: { id: createdIds[0]! } });
  assert.ok(afterSingle.readAt !== null, "Single notification should be marked read");

  // Mark all remaining unread notifications as read in 1 request
  const bulkRes = await fetch(`${baseUrl}/api/notifications/read-all`, {
    method: "PATCH",
    headers: {
      Cookie: cookie,
      Origin: "http://localhost:3000",
    },
  });
  assert.equal(bulkRes.status, 200);
  const bulkJson = (await bulkRes.json()) as { ok: boolean; updated: number };
  assert.equal(bulkJson.ok, true);
  assert.ok(bulkJson.updated >= 4, `Expected >= 4 notifications marked read, got ${bulkJson.updated}`);

  const remainingUnread = await prisma.notification.count({
    where: { recipientId: president.id, readAt: null },
  });
  assert.equal(remainingUnread, 0, "All unread notifications should be cleared in 1 click");
});

test("NotificationsWorkspace exposes direct Mark as read buttons and 1-click Mark all buttons", () => {
  const src = readFileSync(
    resolve(process.cwd(), "src/components/notifications-workspace.tsx"),
    "utf8",
  );
  assert.match(src, /Mark as read/);
  assert.match(src, /Mark all as read/);
  assert.match(src, /notification-read-btn/);
  assert.ok(!src.includes("RowActionMenu"), "Mark as read should be a direct button, not hidden in a row menu");
  assert.ok(!src.includes("segmented-tabs"));
  assert.ok(!src.includes('role="tablist"'));
});
