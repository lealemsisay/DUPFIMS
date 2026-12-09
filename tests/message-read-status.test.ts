import "./setup-env";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { prisma } from "../backend/prisma";
import {
  createConversation,
  decidePendingMessage,
  listConversations,
  markConversationRead,
  sendChatMessage,
} from "../backend/messaging/messaging-service";
import { processNotificationOutbox } from "../backend/notifications/notification-repository";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser } from "./helpers/fixtures";

after(async () => prisma.$disconnect());

const pfpPermissions = new Set(["messages:read", "messages:send", "messages:broadcast", "messages:approve"]);
const pfvpPermissions = new Set(["messages:read", "messages:send", "messages:broadcast:approval"]);
const recipientPermissions = new Set(["messages:read"]);

async function participant(conversationId: string, userId: string) {
  return prisma.conversationParticipant.findUniqueOrThrow({ where: { conversationId_userId: { conversationId, userId } } });
}

test("send, deliver, and notification creation never mark messages read; recipient open marks only recipient read", async () => {
  await resetTestDatabase();
  const sender = await createFixtureUser({ fullName: "PF President", username: "read.sender", roleName: "Peace Forum President", password: "Temp1234" });
  const recipient = await createFixtureUser({ fullName: "PFVP", username: "read.recipient", roleName: "Peace Forum Vice President", password: "Temp1234" });

  const { conversation } = await createConversation(sender.id, pfpPermissions, { type: "DIRECT", participantIds: [recipient.id] });
  const conversationId = conversation.id;
  assert.equal((await participant(conversationId, sender.id)).lastReadAt, null);
  assert.equal((await participant(conversationId, recipient.id)).lastReadAt, null);

  const message = await sendChatMessage(sender.id, pfpPermissions, conversationId, { body: "Read status check" });
  assert.equal((await participant(conversationId, sender.id)).lastReadAt, null, "sending must not mark sender read");
  assert.equal((await participant(conversationId, recipient.id)).lastReadAt, null, "delivery must not mark recipient read");

  await processNotificationOutbox();
  const notifications = await prisma.notification.findMany({ where: { title: { in: ["Message sent", "New message"] } } });
  assert.ok(notifications.some((n) => n.recipientId === sender.id));
  assert.ok(notifications.some((n) => n.recipientId === recipient.id));
  assert.ok(notifications.every((n) => n.readAt === null), "notification creation must not mark read");

  const recipientUnreadBefore = await listConversations(recipient.id, recipientPermissions);
  assert.equal(recipientUnreadBefore.unreadTotal, 1);
  const senderView = await listConversations(sender.id, pfpPermissions);
  assert.equal(senderView.unreadTotal, 0);

  await markConversationRead(recipient.id, conversationId);
  const recipientUnreadAfter = await listConversations(recipient.id, recipientPermissions);
  assert.equal(recipientUnreadAfter.unreadTotal, 0);
  assert.ok((await participant(conversationId, recipient.id)).lastReadAt);
  assert.equal((await participant(conversationId, sender.id)).lastReadAt, null, "recipient reading does not mark sender read");
  // Notification read state is separate and was not auto-marked by message read.
  const sentNotification = await prisma.notification.findFirstOrThrow({ where: { recipientId: recipient.id, title: "New message" } });
  assert.equal(sentNotification.readAt, null);
  void message;
});

test("pending broadcast opened before approval remains unread after delivery unless recipient opened after it was visible", async () => {
  await resetTestDatabase();
  const pfvp = (await prisma.user.findFirst({
      where: { status: "ACTIVE", roles: { some: { role: { name: "Peace Forum Vice President" } } } },
      select: { id: true },
    })) ?? (await createFixtureUser({ fullName: "PFVP Sender", username: "pending.sender", roleName: "Peace Forum Vice President", password: "Temp1234" }));
  const pfp = (await prisma.user.findFirst({
      where: { status: "ACTIVE", roles: { some: { role: { name: "Peace Forum President" } } } },
      select: { id: true },
    })) ?? (await createFixtureUser({ fullName: "PFP Approver", username: "pending.approver", roleName: "Peace Forum President", password: "Temp1234" }));
  const recipient1 = await createFixtureUser({ fullName: "Recipient One", username: "pending.rec1", roleName: "Peace Values Education", password: "Temp1234" });
  const recipient2 = await createFixtureUser({ fullName: "Recipient Two", username: "pending.rec2", roleName: "Women Affairs", password: "Temp1234" });

  const { conversation } = await createConversation(pfvp.id, pfvpPermissions, { type: "GROUP", title: "Pending", participantIds: [recipient1.id, recipient2.id] });
  // A pending broadcast announcement (the group chat send path itself no longer
  // creates pending messages). The approval pipeline must remain intact.
  const sent = await prisma.chatMessage.create({
    data: {
      conversationId: conversation.id,
      senderId: pfvp.id,
      body: "Broadcast pending approval",
      status: "PENDING",
    },
    select: { id: true },
  });
  const pendingId = sent.id;

  // Recipient opens while nothing deliverable is visible; must not mark future content read.
  await markConversationRead(recipient1.id, conversation.id);
  await decidePendingMessage(pfp.id, pendingId, "APPROVE");
  const list = await listConversations(recipient1.id, recipientPermissions);
  assert.equal(list.unreadTotal, 1, "approval after opening pending content leaves recipient unread");
  const list2 = await listConversations(recipient2.id, recipientPermissions);
  assert.equal(list2.unreadTotal, 1);

  await markConversationRead(recipient1.id, conversation.id);
  assert.equal((await listConversations(recipient1.id, recipientPermissions)).unreadTotal, 0);
  assert.equal((await listConversations(recipient2.id, recipientPermissions)).unreadTotal, 1, "recipient read states remain independent");
});
