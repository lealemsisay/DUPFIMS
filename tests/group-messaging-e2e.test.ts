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
const cookies = new Map<string, string>();
const ids = new Map<string, string>();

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
}

async function api(username: string, path: string, options: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...options, cookie: cookies.get(username)! });
  const body = await response.json().catch(() => null);
  return { status: response.status, body: body as any };
}

before(async () => {
  await resetTestDatabase();
  const fixtures: Array<[string, string]> = [
    ["e2e.pfp", "Peace Forum President"],
    ["e2e.pfvp", "Peace Forum Vice President"],
    ["e2e.secretary", "Secretary"],
    ["e2e.women", "Women Affairs"],
    ["e2e.police", "Campus Police"],
    ["e2e.rr", "Rapid Response and Early Warning"],
  ];
  for (const [username, roleName] of fixtures) {
    const user = await createFixtureUser({ fullName: username, username, roleName, password: "Temp1234" });
    ids.set(username, user.id);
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

test("every group member sees every message sent by any executive, with unread counts and notifications", async () => {
  const members = ["e2e.pfvp", "e2e.secretary", "e2e.women", "e2e.police", "e2e.rr"];
  const created = await api("e2e.pfp", "/api/messaging/conversations", {
    method: "POST",
    body: { type: "GROUP", title: "End to end group", participantIds: members.map((member) => ids.get(member)) },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const groupId = created.body.conversation.id as string;

  // Senders of different PF roles send freely; ordinary group chat needs no approval.
  const senders = ["e2e.pfp", "e2e.secretary", "e2e.women", "e2e.police", "e2e.rr"];
  for (const [index, sender] of senders.entries()) {
    const body = `Message ${index + 1} from ${sender}`;
    const sent = await api(sender, `/api/messaging/conversations/${groupId}/messages`, { method: "POST", body: { body } });
    assert.equal(sent.status, 201, `${sender} send: ${JSON.stringify(sent.body)}`);
    assert.equal(sent.body.status, "APPROVED", `${sender} message is delivered without approval`);
  }

  for (const member of [...members, "e2e.pfp"]) {
    const thread = await api(member, `/api/messaging/conversations/${groupId}`);
    assert.equal(thread.status, 200, `${member} opens the group`);
    const bodies = (thread.body.messages as Array<{ body: string }>).map((message) => message.body);
    for (const [index, sender] of senders.entries()) {
      assert.ok(bodies.includes(`Message ${index + 1} from ${sender}`), `${member} sees message from ${sender}`);
    }
  }

  // Members who never opened the group keep all messages unread.
  const list = await api("e2e.police", "/api/messaging/conversations");
  const entry = (list.body.conversations as Array<{ id: string; unreadCount: number }>).find((item) => item.id === groupId);
  assert.ok(entry);
  assert.ok(entry!.unreadCount >= 1, "unread count reflects unviewed group messages");

  // Notifications were delivered to each member (outbox processed on send).
  for (const member of members) {
    const notification = await prisma.notification.findFirst({
      where: { recipientId: ids.get(member)!, title: "New message" },
    });
    assert.ok(notification, `${member} got a message notification`);
    assert.equal(notification!.readAt, null, "notification is unread until the member reads it");
  }

  // Conversation history persists across logout and login (fresh session cookie).
  await login("e2e.women");
  const afterLogin = await api("e2e.women", `/api/messaging/conversations/${groupId}`);
  assert.equal(afterLogin.status, 200, "member reopens the same group after logging in again");
  const persisted = (afterLogin.body.messages as Array<{ body: string }>).map((message) => message.body);
  for (const [index, sender] of senders.entries()) {
    assert.ok(
      persisted.includes(`Message ${index + 1} from ${sender}`),
      `history keeps the message from ${sender} after logout/login`,
    );
  }

  // No ordinary group message was ever held for approval.
  assert.equal(
    await prisma.chatMessage.count({ where: { conversationId: groupId, status: "PENDING" } }),
    0,
    "group messages are never left pending approval",
  );
});
