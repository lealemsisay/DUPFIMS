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

type Fixture = { id: string; username: string };
let pfp: Fixture;
let pfvp: Fixture;
let secretary: Fixture;
let women: Fixture;
let police: Fixture;
let outsider: Fixture;
let uniPresident: Fixture;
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
  const cookie = response.headers.getSetCookie().map((v) => v.split(";")[0]).find((v) => v.startsWith("dupfims_session="));
  assert.ok(cookie);
  cookies.set(username, cookie);
  return cookie;
}

async function api(username: string, path: string, options: { method?: string; body?: unknown } = {}) {
  const response = await request(path, { ...options, cookie: cookies.get(username)! });
  const body = await response.json().catch(() => null);
  return { status: response.status, body: body as any };
}

async function createGroup(sender: string, participantIds: string[], title: string) {
  const result = await api(sender, "/api/messaging/conversations", { method: "POST", body: { type: "GROUP", title, participantIds } });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body.conversation.id as string;
}

async function unreadFor(username: string, conversationId: string) {
  const list = await api(username, "/api/messaging/conversations");
  assert.equal(list.status, 200);
  const entry = (list.body.conversations as Array<{ id: string; unreadCount: number }>).find((c) => c.id === conversationId);
  return entry?.unreadCount ?? null;
}

before(async () => {
  await resetTestDatabase();
  pfp = await createFixtureUser({ fullName: "Group PFP", username: "grp.pfp", roleName: "Peace Forum President", password: "Temp1234" });
  pfvp = await createFixtureUser({ fullName: "Group PFVP", username: "grp.pfvp", roleName: "Peace Forum Vice President", password: "Temp1234" });
  secretary = await createFixtureUser({ fullName: "Group Secretary", username: "grp.secretary", roleName: "Secretary", password: "Temp1234" });
  women = await createFixtureUser({ fullName: "Group Women", username: "grp.women", roleName: "Women Affairs", password: "Temp1234" });
  police = await createFixtureUser({ fullName: "Group Police", username: "grp.police", roleName: "Campus Police", password: "Temp1234" });
  outsider = await createFixtureUser({ fullName: "Group Outsider", username: "grp.outsider", roleName: "President's Office Staff", password: "Temp1234" });
  uniPresident = await createFixtureUser({ fullName: "Group UP", username: "grp.up", roleName: "University President", password: "Temp1234" });

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;

  for (const fixture of [pfp, pfvp, secretary, women, police, outsider, uniPresident]) {
    await login(fixture.username);
  }
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

test("every group member receives group messages, sees unread counts, and can open the group without recreating it", async () => {
  const groupId = await createGroup("grp.pfp", [pfvp.id, women.id, police.id], "All Campus Response");

  for (const member of ["grp.pfvp", "grp.women", "grp.police"]) {
    const list = await api(member, "/api/messaging/conversations");
    assert.ok(
      (list.body.conversations as Array<{ id: string }>).some((c) => c.id === groupId),
      `${member} must see the group in their conversation list`,
    );
    const thread = await api(member, `/api/messaging/conversations/${groupId}`);
    assert.equal(thread.status, 200, `${member} must open the group`);
  }

  const sent = await api("grp.pfp", `/api/messaging/conversations/${groupId}/messages`, {
    method: "POST",
    body: { body: "Group roll call: respond when you see this." },
  });
  assert.equal(sent.status, 201);

  for (const member of ["grp.pfvp", "grp.women", "grp.police"]) {
    const thread = await api(member, `/api/messaging/conversations/${groupId}`);
    const bodies = (thread.body.messages as Array<{ body: string }>).map((m) => m.body);
    assert.ok(
      bodies.includes("Group roll call: respond when you see this."),
      `${member} must receive the group message without recreating the group`,
    );
    assert.equal(await unreadFor(member, groupId), 1, `${member} has one unread group message`);
  }
  assert.equal(await unreadFor("grp.pfp", groupId), 0, "sender does not gain unread for own message");

  // Reading is per recipient; one member reading does not clear another's unread.
  assert.equal((await api("grp.women", `/api/messaging/conversations/${groupId}/read`, { method: "PATCH", body: {} })).status, 200);
  assert.equal(await unreadFor("grp.women", groupId), 0);
  assert.equal(await unreadFor("grp.police", groupId), 1);
  assert.equal(await unreadFor("grp.pfvp", groupId), 1);

  // Members reply; the whole group sees each reply.
  const reply = await api("grp.police", `/api/messaging/conversations/${groupId}/messages`, { method: "POST", body: { body: "Campus Police received." } });
  assert.equal(reply.status, 201);
  for (const member of ["grp.pfp", "grp.pfvp", "grp.women"]) {
    const thread = await api(member, `/api/messaging/conversations/${groupId}`);
    assert.ok((thread.body.messages as Array<{ body: string }>).some((m) => m.body === "Campus Police received."), `${member} sees the police reply`);
  }

  // A non-member can neither list nor open the group.
  assert.equal((await api("grp.outsider", `/api/messaging/conversations/${groupId}`)).status, 404);
});

test("group messages beyond the first 200 are still delivered to every member", async () => {
  const groupId = await createGroup("grp.pfp", [pfvp.id, women.id], "Long Running Group");
  // Seed 200 older approved messages directly, then deliver the 201st through
  // the real API. Taking the oldest chunk would hide the newest message.
  await prisma.chatMessage.createMany({
    data: Array.from({ length: 210 }, (_, index) => ({
      conversationId: groupId,
      senderId: pfp.id,
      body: `Historical message ${index + 1}`,
      status: "APPROVED" as const,
      createdAt: new Date(Date.now() - (210 - index) * 60_000),
    })),
  });
  const latest = await api("grp.pfp", `/api/messaging/conversations/${groupId}/messages`, {
    method: "POST",
    body: { body: "Newest message must be delivered." },
  });
  assert.equal(latest.status, 201);
  for (const member of ["grp.pfvp", "grp.women"]) {
    const thread = await api(member, `/api/messaging/conversations/${groupId}`);
    const bodies = (thread.body.messages as Array<{ body: string }>).map((m) => m.body);
    assert.ok(bodies.includes("Newest message must be delivered."), `${member} receives the newest group message`);
    assert.equal(bodies.length, 200, "the latest 200-message window is returned");
    assert.ok(!bodies.includes("Historical message 1"), "the oldest message falls outside the window");
  }
});

test("a group administrator can add members who then receive subsequent messages; others cannot add", async () => {
  const groupId = await createGroup("grp.pfp", [pfvp.id, women.id], "Membership Group");
  const added = await api("grp.pfp", `/api/messaging/conversations/${groupId}/participants`, {
    method: "POST",
    body: { participantIds: [police.id] },
  });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.deepEqual(added.body.added, [police.id]);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "CONVERSATION_PARTICIPANTS_ADDED", entityId: groupId } }));

  const sent = await api("grp.pfp", `/api/messaging/conversations/${groupId}/messages`, {
    method: "POST",
    body: { body: "Welcome to the group, Campus Police." },
  });
  assert.equal(sent.status, 201);
  const policeThread = await api("grp.police", `/api/messaging/conversations/${groupId}`);
  assert.equal(policeThread.status, 200);
  assert.ok((policeThread.body.messages as Array<{ body: string }>).some((m) => m.body === "Welcome to the group, Campus Police."));

  // A non-administrator member cannot add members.
  const denied = await api("grp.women", `/api/messaging/conversations/${groupId}/participants`, {
    method: "POST",
    body: { participantIds: [outsider.id] },
  });
  assert.equal(denied.status, 403);
  // System Administrator accounts can never become members.
  const sa = await prisma.user.findFirstOrThrow({ where: { roles: { some: { role: { name: "System Administrator" } } } }, select: { id: true } });
  const saAttempt = await api("grp.pfp", `/api/messaging/conversations/${groupId}/participants`, {
    method: "POST",
    body: { participantIds: [sa.id] },
  });
  assert.equal(saAttempt.status, 403);
});

test("ordinary group messages from every PF role are delivered immediately without approval", async () => {
  const groupId = await createGroup("grp.pfp", [pfvp.id, women.id], "No Approval Group");
  const sent = await api("grp.pfvp", `/api/messaging/conversations/${groupId}/messages`, {
    method: "POST",
    body: { body: "Vice President group update." },
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.status, "APPROVED", "group chat does not wait for approval");

  // Members receive it immediately; no approval request notification exists.
  for (const member of ["grp.women", "grp.pfp"]) {
    const thread = await api(member, `/api/messaging/conversations/${groupId}`);
    assert.ok(
      (thread.body.messages as Array<{ body: string }>).some(
        (m) => m.body === "Vice President group update.",
      ),
      `${member} receives the group message without approval`,
    );
  }
  assert.equal(await unreadFor("grp.women", groupId), 1);
  assert.equal(
    await prisma.notification.count({ where: { title: "Message approval required" } }),
    0,
    "no approval request is generated for ordinary group messages",
  );
  assert.equal(await prisma.chatMessage.count({ where: { conversationId: groupId, status: "PENDING" } }), 0);
});

test("group conversation history survives logout and login and unread state stays until viewed", async () => {
  const groupId = await createGroup("grp.pfp", [pfvp.id, women.id], "Persistent Group");
  const first = await api("grp.pfp", `/api/messaging/conversations/${groupId}/messages`, {
    method: "POST",
    body: { body: "Historical group message." },
  });
  assert.equal(first.status, 201);
  const reply = await api("grp.women", `/api/messaging/conversations/${groupId}/messages`, {
    method: "POST",
    body: { body: "Reply from Women Affairs." },
  });
  assert.equal(reply.status, 201);
  assert.equal(await unreadFor("grp.pfvp", groupId), 2, "unread stays until the member views the group");

  // A fresh login (new session cookie) still returns the same stored history.
  await login("grp.pfvp");
  const thread = await api("grp.pfvp", `/api/messaging/conversations/${groupId}`);
  assert.equal(thread.status, 200);
  const bodies = (thread.body.messages as Array<{ body: string }>).map((m) => m.body);
  assert.ok(bodies.includes("Historical group message."));
  assert.ok(bodies.includes("Reply from Women Affairs."));

  assert.equal((await api("grp.pfvp", `/api/messaging/conversations/${groupId}/read`, { method: "PATCH", body: {} })).status, 200);
  assert.equal(await unreadFor("grp.pfvp", groupId), 0, "viewing clears only that member's unread state");
});
