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

type Fixture = { id: string; username: string };

let pfPresident: Fixture;
let pfVicePresident: Fixture;
let secretary: Fixture;
let member: Fixture;
let officeStaff: Fixture;
let uniPresident: Fixture;
let admin: Fixture;

let pfPresidentCookie: string;
let pfVicePresidentCookie: string;
let secretaryCookie: string;
let memberCookie: string;
let officeStaffCookie: string;
let uniPresidentCookie: string;
let adminCookie: string;

async function request(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string } = {},
) {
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
  assert.equal(response.status, 200, `login failed for ${username}`);
  const cookie = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .find((entry) => entry.startsWith("dupfims_session="));
  assert.ok(cookie, `no session cookie for ${username}`);
  return cookie;
}

function assertStatus(
  response: Awaited<ReturnType<typeof request>>,
  expected: number,
  label: string,
) {
  assert.equal(response.status, expected, `${label}: expected ${expected}, got ${response.status}`);
}

before(async () => {
  await resetTestDatabase();

  pfPresident = await createFixtureUser({
    fullName: "Paul Forum President",
    username: "msg.pfpresident",
    roleName: "Peace Forum President",
    password: "Temp1234",
  });
  pfVicePresident = await createFixtureUser({
    fullName: "Vera Forum Vice President",
    username: "msg.pfvp",
    roleName: "Peace Forum Vice President",
    password: "Temp1234",
  });
  secretary = await createFixtureUser({
    fullName: "Sam Secretary",
    username: "msg.secretary",
    roleName: "Secretary",
    password: "Temp1234",
  });
  member = await createFixtureUser({
    fullName: "Mia Member",
    username: "msg.member",
    roleName: "Peace Values Education",
    password: "Temp1234",
  });
  officeStaff = await createFixtureUser({
    fullName: "Olivia Office Staff",
    username: "msg.staff",
    roleName: "President's Office Staff",
    password: "Temp1234",
  });
  uniPresident = await createFixtureUser({
    fullName: "Uma University President",
    username: "msg.unipresident",
    roleName: "University President",
    password: "Temp1234",
  });
  admin = await createFixtureUser({
    fullName: "Adam Administrator",
    username: "msg.admin",
    roleName: "System Administrator",
    password: "Temp1234",
  });

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;

  pfPresidentCookie = await login(pfPresident.username);
  pfVicePresidentCookie = await login(pfVicePresident.username);
  secretaryCookie = await login(secretary.username);
  memberCookie = await login(member.username);
  officeStaffCookie = await login(officeStaff.username);
  uniPresidentCookie = await login(uniPresident.username);
  adminCookie = await login(admin.username);
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

let directConversationId: string;
let directMessageId: string;

test("a Peace Forum President can start a direct conversation and exchange messages", async () => {
  const created = await request("/api/messaging/conversations", {
    method: "POST",
    cookie: pfPresidentCookie,
    body: { type: "DIRECT", participantIds: [member.id] },
  });
  assertStatus(created, 201, "create direct conversation");
  const createdBody = (await created.json()) as {
    conversation: { id: string };
    existing: boolean;
  };
  directConversationId = createdBody.conversation.id;
  assert.equal(createdBody.existing, false);

  const sent = await request(
    `/api/messaging/conversations/${directConversationId}/messages`,
    {
      method: "POST",
      cookie: pfPresidentCookie,
      body: { body: "Hello Mia, welcome to the forum." },
    },
  );
  assertStatus(sent, 201, "send direct message");
  const sentBody = (await sent.json()) as { id: string; status: string };
  directMessageId = sentBody.id;
  assert.equal(sentBody.status, "APPROVED");

  const memberList = await request("/api/messaging/conversations", {
    cookie: memberCookie,
  });
  assertStatus(memberList, 200, "member conversation list");
  const memberListBody = (await memberList.json()) as {
    conversations: Array<{
      id: string;
      unreadCount: number;
      lastMessage: { body: string } | null;
      displayName: string;
    }>;
    unreadTotal: number;
  };
  const conversation = memberListBody.conversations.find(
    (item) => item.id === directConversationId,
  );
  assert.ok(conversation, "member must see the direct conversation");
  assert.equal(conversation.unreadCount, 1);
  assert.equal(conversation.lastMessage?.body, "Hello Mia, welcome to the forum.");
  assert.equal(conversation.displayName, "Paul Forum President");
  assert.equal(memberListBody.unreadTotal, 1);

  const read = await request(
    `/api/messaging/conversations/${directConversationId}/read`,
    { method: "PATCH", cookie: memberCookie, body: {} },
  );
  assertStatus(read, 200, "mark conversation read");

  const afterRead = await request("/api/messaging/conversations", {
    cookie: memberCookie,
  });
  const afterReadBody = (await afterRead.json()) as {
    conversations: Array<{ id: string; unreadCount: number }>;
  };
  assert.equal(
    afterReadBody.conversations.find((item) => item.id === directConversationId)
      ?.unreadCount,
    0,
  );

  const reply = await request(
    `/api/messaging/conversations/${directConversationId}/messages`,
    {
      method: "POST",
      cookie: memberCookie,
      body: { body: "Thank you.", replyToId: directMessageId },
    },
  );
  assertStatus(reply, 201, "reply to a message");

  const thread = await request(
    `/api/messaging/conversations/${directConversationId}`,
    { cookie: pfPresidentCookie },
  );
  assertStatus(thread, 200, "load thread");
  const threadBody = (await thread.json()) as {
    messages: Array<{
      body: string;
      replyTo: { body: string } | null;
      sender: { id: string };
    }>;
  };
  assert.equal(threadBody.messages.length, 2);
  assert.equal(threadBody.messages[1]?.replyTo?.body, "Hello Mia, welcome to the forum.");
});

test("attachments are stored and only readable by conversation participants", async () => {
  const sent = await request(
    `/api/messaging/conversations/${directConversationId}/messages`,
    {
      method: "POST",
      cookie: memberCookie,
      body: {
        body: "See attached",
        attachments: [
          {
            fileName: "note.txt",
            mimeType: "text/plain",
            contentBase64: Buffer.from("attachment body", "utf8").toString("base64"),
          },
        ],
      },
    },
  );
  assertStatus(sent, 201, "send attachment");
  const sentBody = (await sent.json()) as {
    attachments: Array<{ id: string; fileName: string; size: number }>;
  };
  assert.equal(sentBody.attachments.length, 1);
  const attachment = sentBody.attachments[0]!;
  assert.equal(attachment.fileName, "note.txt");
  assert.equal(attachment.size, Buffer.byteLength("attachment body"));

  const download = await request(`/api/messaging/attachments/${attachment.id}`, {
    cookie: pfPresidentCookie,
  });
  assertStatus(download, 200, "participant attachment download");
  assert.equal(await download.text(), "attachment body");

  const denied = await request(`/api/messaging/attachments/${attachment.id}`, {
    cookie: officeStaffCookie,
  });
  assert.equal(
    denied.status,
    404,
    "non participant cannot download the attachment",
  );
});

test("messaging permissions restrict who can start conversations", async () => {
  const secretaryToStaff = await request("/api/messaging/conversations", {
    method: "POST",
    cookie: secretaryCookie,
    body: { type: "DIRECT", participantIds: [officeStaff.id] },
  });
  assert.equal(secretaryToStaff.status, 403);
  const body = (await secretaryToStaff.json()) as { code: string };
  assert.equal(body.code, "RECIPIENT_NOT_ALLOWED");

  const secretaryToExecutive = await request("/api/messaging/conversations", {
    method: "POST",
    cookie: secretaryCookie,
    body: { type: "DIRECT", participantIds: [member.id] },
  });
  assertStatus(secretaryToExecutive, 201, "secretary messages a PF executive");

  const adminAttempt = await request("/api/messaging/conversations", {
    method: "POST",
    cookie: adminCookie,
    body: { type: "DIRECT", participantIds: [member.id] },
  });
  assert.equal(adminAttempt.status, 403, "account without messaging access is blocked");

  const approvals = await request("/api/messaging/approvals", {
    cookie: pfVicePresidentCookie,
  });
  assert.equal(approvals.status, 403, "PF VP cannot approve broadcasts");
});

test("university leadership can broadcast without approval", async () => {
  const created = await request("/api/messaging/conversations", {
    method: "POST",
    cookie: uniPresidentCookie,
    body: { type: "DIRECT", participantIds: [officeStaff.id] },
  });
  assertStatus(created, 201, "university president direct conversation");
  const createdBody = (await created.json()) as { conversation: { id: string } };

  const sent = await request(
    `/api/messaging/conversations/${createdBody.conversation.id}/messages`,
    {
      method: "POST",
      cookie: uniPresidentCookie,
      body: { body: "University-wide update" },
    },
  );
  assertStatus(sent, 201, "university president send message");
  const sentBody = (await sent.json()) as { status: string };
  assert.equal(sentBody.status, "APPROVED");
});

let broadcastConversationId: string;

test("Peace Forum Vice President group messages are delivered immediately without approval", async () => {
  const created = await request("/api/messaging/conversations", {
    method: "POST",
    cookie: pfVicePresidentCookie,
    body: {
      type: "GROUP",
      title: "All campuses update",
      participantIds: [secretary.id, member.id],
    },
  });
  assertStatus(created, 201, "create group");
  const createdBody = (await created.json()) as { conversation: { id: string } };
  broadcastConversationId = createdBody.conversation.id;

  const sent = await request(
    `/api/messaging/conversations/${broadcastConversationId}/messages`,
    {
      method: "POST",
      cookie: pfVicePresidentCookie,
      body: { body: "First group update" },
    },
  );
  assertStatus(sent, 201, "send group message");
  const sentBody = (await sent.json()) as { id: string; status: string };
  assert.equal(sentBody.status, "APPROVED", "group chat does not wait for approval");

  const memberThread = await request(
    `/api/messaging/conversations/${broadcastConversationId}`,
    { cookie: memberCookie },
  );
  assertStatus(memberThread, 200, "member thread");
  const memberThreadBody = (await memberThread.json()) as {
    messages: Array<{ id: string; body: string; status: string }>;
  };
  const delivered = memberThreadBody.messages.find(
    (message) => message.id === sentBody.id,
  );
  assert.equal(delivered?.status, "APPROVED");
  assert.equal(delivered?.body, "First group update");

  const approvals = await request("/api/messaging/approvals", {
    cookie: pfPresidentCookie,
  });
  assertStatus(approvals, 200, "approval queue");
  const approvalsBody = (await approvals.json()) as {
    messages: Array<{ id: string }>;
  };
  assert.equal(
    approvalsBody.messages.some((message) => message.id === sentBody.id),
    false,
    "ordinary group messages never enter the approval queue",
  );
});

test("the broadcast approval flow still returns and approves explicitly pending messages", async () => {
  // Ordinary group chat bypasses approval, but announcements created as pending
  // broadcasts keep the existing return/approve workflow.
  const returnedDraft = await prisma.chatMessage.create({
    data: {
      conversationId: broadcastConversationId,
      senderId: pfVicePresident.id,
      body: "First broadcast draft",
      status: "PENDING",
    },
    select: { id: true },
  });
  const approvals = await request("/api/messaging/approvals", {
    cookie: pfPresidentCookie,
  });
  assertStatus(approvals, 200, "approval queue");
  const approvalsBody = (await approvals.json()) as {
    messages: Array<{ id: string; conversation: { title: string | null } }>;
  };
  const queued = approvalsBody.messages.find(
    (message) => message.id === returnedDraft.id,
  );
  assert.ok(queued, "pending broadcast appears in the approval queue");
  assert.equal(queued.conversation.title, "All campuses update");

  const missingReason = await request(
    `/api/messaging/messages/${returnedDraft.id}/approval`,
    { method: "PATCH", cookie: pfPresidentCookie, body: { action: "RETURN" } },
  );
  assert.equal(missingReason.status, 400);
  const missingReasonBody = (await missingReason.json()) as { code: string };
  assert.equal(missingReasonBody.code, "REASON_REQUIRED");

  const returned = await request(
    `/api/messaging/messages/${returnedDraft.id}/approval`,
    {
      method: "PATCH",
      cookie: pfPresidentCookie,
      body: { action: "RETURN", reason: "Please add the campus schedule." },
    },
  );
  assertStatus(returned, 200, "return pending broadcast");
  const returnedBody = (await returned.json()) as {
    status: string;
    approvalReason: string;
  };
  assert.equal(returnedBody.status, "RETURNED");
  assert.equal(returnedBody.approvalReason, "Please add the campus schedule.");

  const senderThread = await request(
    `/api/messaging/conversations/${broadcastConversationId}`,
    { cookie: pfVicePresidentCookie },
  );
  const senderThreadBody = (await senderThread.json()) as {
    messages: Array<{ id: string; status: string; approvalReason: string | null }>;
  };
  const returnedMessage = senderThreadBody.messages.find(
    (message) => message.id === returnedDraft.id,
  );
  assert.equal(returnedMessage?.status, "RETURNED");
  assert.equal(returnedMessage?.approvalReason, "Please add the campus schedule.");

  const finalDraft = await prisma.chatMessage.create({
    data: {
      conversationId: broadcastConversationId,
      senderId: pfVicePresident.id,
      body: "Second broadcast, final version",
      status: "PENDING",
    },
    select: { id: true },
  });
  const approved = await request(
    `/api/messaging/messages/${finalDraft.id}/approval`,
    { method: "PATCH", cookie: pfPresidentCookie, body: { action: "APPROVE" } },
  );
  assertStatus(approved, 200, "approve broadcast");
  const approvedBody = (await approved.json()) as {
    status: string;
    approvedAt: string | null;
  };
  assert.equal(approvedBody.status, "APPROVED");
  assert.ok(approvedBody.approvedAt);

  const memberThread = await request(
    `/api/messaging/conversations/${broadcastConversationId}`,
    { cookie: memberCookie },
  );
  const memberThreadBody = (await memberThread.json()) as {
    messages: Array<{ body: string; status: string }>;
  };
  assert.ok(
    memberThreadBody.messages.some(
      (message) =>
        message.body === "Second broadcast, final version" && message.status === "APPROVED",
    ),
    "an approved pending message is delivered to participants",
  );

  const audit = await prisma.auditLog.findFirst({
    where: { action: "CHAT_MESSAGE_APPROVED", entityId: finalDraft.id },
  });
  assert.ok(audit, "approval is audited");
});
