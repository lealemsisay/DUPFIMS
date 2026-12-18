import { Prisma, type ChatMessageStatus } from "@prisma/client";
import { prisma } from "../prisma";
import {
  enqueueNotification,
  processNotificationOutbox,
} from "../notifications/notification-repository";

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;

export const chatAttachmentMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/webm",
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
] as const;

export const pfExecutiveRoleNames = [
  "Peace Forum President",
  "Peace Forum Vice President",
  "Secretary",
  "President's Representative",
  "Peace Values Education",
  "Women Affairs",
  "Media and Communication",
  "Rapid Response and Early Warning",
  "Command Post",
  "Campus Police",
] as const;

const broadcastRoleNames = [
  "Peace Forum President",
  "University President",
  "University Vice President",
  "President's Office Chairman",
] as const;

export type MessagingPermissionSet = Set<string>;

export class MessagingError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = "MESSAGING_ERROR",
  ) {
    super(message);
  }
}

const personSelect = {
  id: true,
  fullName: true,
  username: true,
  profilePhotoUpdatedAt: true,
} as const;

const participantSelect = {
  userId: true,
  joinedAt: true,
  lastReadAt: true,
  isAdmin: true,
  user: {
    select: {
      ...personSelect,
      roles: { select: { role: { select: { name: true } } } },
    },
  },
} as const;

const messageInclude = {
  sender: { select: personSelect },
  approvedBy: { select: personSelect },
  replyTo: {
    select: {
      id: true,
      body: true,
      createdAt: true,
      sender: { select: personSelect },
    },
  },
  attachments: {
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      size: true,
      createdAt: true,
    },
  },
} as const;

const conversationInclude = {
  participants: { select: participantSelect },
  createdBy: { select: personSelect },
} as const;

type ConversationWithParticipants = Prisma.ConversationGetPayload<{
  include: typeof conversationInclude;
}>;

type MessageWithRelations = Prisma.ChatMessageGetPayload<{
  include: typeof messageInclude;
}>;

export function hasMessagingPermission(
  permissions: MessagingPermissionSet,
  key: string,
) {
  return permissions.has(key);
}

export function canSendMessages(permissions: MessagingPermissionSet) {
  return permissions.has("messages:send");
}

export function canBroadcast(permissions: MessagingPermissionSet) {
  return permissions.has("messages:broadcast");
}

export function requiresBroadcastApproval(permissions: MessagingPermissionSet) {
  return (
    permissions.has("messages:broadcast:approval") &&
    !permissions.has("messages:broadcast")
  );
}

export function canApproveMessages(permissions: MessagingPermissionSet) {
  return permissions.has("messages:approve");
}

export function isPfExecutive(roleNames: string[]) {
  return roleNames.some((name) =>
    (pfExecutiveRoleNames as readonly string[]).includes(name),
  );
}

export function isBroadcastLeader(roleNames: string[]) {
  return roleNames.some((name) =>
    (broadcastRoleNames as readonly string[]).includes(name),
  );
}

const visibilityCacheHost = globalThis as typeof globalThis & {
  __dupfimsConversationVisibility?: Map<string, boolean>;
};

function getVisibilityCache() {
  if (!visibilityCacheHost.__dupfimsConversationVisibility) {
    visibilityCacheHost.__dupfimsConversationVisibility = new Map();
  }
  return visibilityCacheHost.__dupfimsConversationVisibility;
}

async function resolveConversationVisibilityMap(conversationIds: string[]) {
  const uniqueIds = [...new Set(conversationIds.filter(Boolean))];
  const cache = getVisibilityCache();
  const missingIds = uniqueIds.filter((id) => !cache.has(id));

  if (missingIds.length > 0) {
    const logs = await prisma.auditLog.findMany({
      where: {
        entityType: "Conversation",
        entityId: { in: missingIds },
        action: {
          in: ["CONVERSATION_CREATED", "CONVERSATION_PERMISSIONS_UPDATED"],
        },
      },
      orderBy: { createdAt: "asc" },
      select: { entityId: true, detail: true },
    });
    for (const log of logs) {
      if (!log.entityId || !log.detail || typeof log.detail !== "object" || Array.isArray(log.detail)) {
        continue;
      }
      const value = (log.detail as Record<string, unknown>).membersVisibleToMembers;
      if (typeof value === "boolean") {
        cache.set(log.entityId, value);
      }
    }
    for (const id of missingIds) {
      if (!cache.has(id)) {
        cache.set(id, true);
      }
    }
  }

  const result = new Map<string, boolean>();
  for (const id of uniqueIds) {
    result.set(id, cache.get(id) ?? true);
  }
  return result;
}

function conversationTitle(
  conversation: ConversationWithParticipants,
  viewerId: string,
) {
  if (conversation.type === "GROUP") {
    return conversation.title ?? "Group conversation";
  }
  const other = conversation.participants.find(
    (participant) => participant.userId !== viewerId,
  );
  return other?.user.fullName ?? "Direct conversation";
}

export function serializeParticipant(
  participant: ConversationWithParticipants["participants"][number],
) {
  return {
    id: participant.user.id,
    userId: participant.userId,
    fullName: participant.user.fullName,
    username: participant.user.username,
    roles: participant.user.roles.map(({ role }) => role.name),
    joinedAt: participant.joinedAt.toISOString(),
    lastReadAt: participant.lastReadAt?.toISOString() ?? null,
    isAdmin: participant.isAdmin,
    hasPhoto: Boolean(participant.user.profilePhotoUpdatedAt),
  };
}

function buildConversationVisibilityForViewer(
  conversation: ConversationWithParticipants,
  viewerId: string,
  membersVisibleToMembers: boolean,
) {
  const viewerMembership = conversation.participants.find(
    (participant) => participant.userId === viewerId,
  );
  const isGroup = conversation.type === "GROUP";
  const isGroupAdmin = isGroup && Boolean(viewerMembership?.isAdmin);
  const effectiveVisible = isGroup ? membersVisibleToMembers : true;
  const canViewMembers = !isGroup || isGroupAdmin || effectiveVisible;
  const visibleParticipants = canViewMembers
    ? conversation.participants
    : conversation.participants.filter((participant) => participant.userId === viewerId);

  return {
    membersVisibleToMembers: effectiveVisible,
    canViewMembers,
    canManageGroupPermissions: isGroupAdmin,
    memberCount: conversation.participants.length,
    participants: visibleParticipants.map(serializeParticipant),
  };
}

function serializeMessage(message: MessageWithRelations) {
  return {
    id: message.id,
    conversationId: message.conversationId,
    body: message.body,
    status: message.status,
    approvalReason: message.approvalReason,
    approvedAt: message.approvedAt?.toISOString() ?? null,
    approvedBy: message.approvedBy,
    createdAt: message.createdAt.toISOString(),
    updatedAt: message.updatedAt.toISOString(),
    sender: message.sender,
    replyTo: message.replyTo
      ? {
          id: message.replyTo.id,
          body: message.replyTo.body,
          createdAt: message.replyTo.createdAt.toISOString(),
          sender: message.replyTo.sender,
        }
      : null,
    attachments: message.attachments.map((attachment) => ({
      ...attachment,
      createdAt: attachment.createdAt.toISOString(),
    })),
  };
}

export async function loadConversationForUser(conversationId: string, userId: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, participants: { some: { userId } } },
    include: conversationInclude,
  });
  if (!conversation) {
    throw new MessagingError("Conversation not found.", 404, "CONVERSATION_NOT_FOUND");
  }
  return conversation;
}

async function visibleMessages(
  conversationId: string,
  viewerId: string,
  take = 200,
) {
  // Keep the newest messages: taking the oldest 200 would silently stop
  // delivering new group messages once a conversation passes that count.
  const messages = await prisma.chatMessage.findMany({
    where: {
      conversationId,
      OR: [
        { status: "APPROVED" },
        { senderId: viewerId },
        { status: "PENDING", senderId: viewerId },
      ],
    },
    include: messageInclude,
    orderBy: { createdAt: "desc" },
    take,
  });
  return messages.reverse();
}

export async function listConversations(
  userId: string,
  permissions: MessagingPermissionSet,
  search?: string,
) {
  const conversations = await prisma.conversation.findMany({
    where: {
      participants: { some: { userId } },
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              {
                participants: {
                  some: {
                    user: { fullName: { contains: search, mode: "insensitive" } },
                  },
                },
              },
              {
                messages: {
                  some: {
                    body: { contains: search, mode: "insensitive" },
                    status: "APPROVED",
                  },
                },
              },
            ],
          }
        : {}),
    },
    include: conversationInclude,
    orderBy: { updatedAt: "desc" },
    take: 100,
  });

  const visibilityByConversation = await resolveConversationVisibilityMap(
    conversations.map((conversation) => conversation.id),
  );

  const results = await Promise.all(
    conversations.map(async (conversation) => {
      const membership = conversation.participants.find(
        (participant) => participant.userId === userId,
      );
      const lastReadAt = membership?.lastReadAt ?? new Date(0);
      const [lastMessage, unreadCount, messageCount] = await Promise.all([
        prisma.chatMessage.findFirst({
          where: {
            conversationId: conversation.id,
            OR: [{ status: "APPROVED" }, { senderId: userId }],
          },
          include: messageInclude,
          orderBy: { createdAt: "desc" },
        }),
        prisma.chatMessage.count({
          where: {
            conversationId: conversation.id,
            senderId: { not: userId },
            status: "APPROVED",
            OR: [
              { createdAt: { gt: lastReadAt } },
              { approvedAt: { gt: lastReadAt } },
            ],
          },
        }),
        prisma.chatMessage.count({
          where: {
            conversationId: conversation.id,
            OR: [{ status: "APPROVED" }, { senderId: userId }],
          },
        }),
      ]);
      const visibility = buildConversationVisibilityForViewer(
        conversation,
        userId,
        visibilityByConversation.get(conversation.id) ?? true,
      );
      return {
        id: conversation.id,
        type: conversation.type,
        title: conversation.title,
        displayName: conversationTitle(conversation, userId),
        ...visibility,
        createdBy: conversation.createdBy,
        createdAt: conversation.createdAt.toISOString(),
        updatedAt: conversation.updatedAt.toISOString(),
        lastMessage: lastMessage ? serializeMessage(lastMessage) : null,
        unreadCount,
        messageCount,
        // Ordinary group conversations are delivered immediately. Broadcast
        // approval applies to announcements, not group chat.
        requiresApproval: false,
        canApprove: canApproveMessages(permissions),
      };
    }),
  );

  return {
    conversations: results,
    unreadTotal: results.reduce((total, item) => total + item.unreadCount, 0),
    canSend: canSendMessages(permissions),
    canBroadcast: canBroadcast(permissions),
    // Group chat never waits for approval; broadcasts keep their own flow.
    requiresApproval: false,
    canApprove: canApproveMessages(permissions),
  };
}

export async function getConversation(
  userId: string,
  conversationId: string,
) {
  const conversation = await loadConversationForUser(conversationId, userId);
  const [messages, visibilityByConversation] = await Promise.all([
    visibleMessages(conversationId, userId),
    resolveConversationVisibilityMap([conversationId]),
  ]);
  const visibility = buildConversationVisibilityForViewer(
    conversation,
    userId,
    visibilityByConversation.get(conversationId) ?? true,
  );
  return {
    id: conversation.id,
    type: conversation.type,
    title: conversation.title,
    displayName: conversationTitle(conversation, userId),
    ...visibility,
    createdBy: conversation.createdBy,
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
    messages: messages.map(serializeMessage),
  };
}

export async function listRecipients(
  userId: string,
  permissions: MessagingPermissionSet,
) {
  const send = canSendMessages(permissions);
  const broadcast = canBroadcast(permissions);
  const approval = requiresBroadcastApproval(permissions);

  const users = await prisma.user.findMany({
    where: {
      status: "ACTIVE",
      id: { not: userId },
      AND: [
        { roles: { none: { role: { name: "System Administrator" } } } },
        { roles: { some: { role: { permissions: { some: { permission: { key: "messages:read" } } } } } } },
        ...(!broadcast && !approval
          ? [{ roles: { some: { role: { name: { in: [...pfExecutiveRoleNames] } } } } }]
          : []),
      ],
    },
    select: {
      id: true,
      fullName: true,
      username: true,
      profilePhotoUpdatedAt: true,
      roles: { select: { role: { select: { name: true } } } },
    },
    orderBy: { fullName: "asc" },
    take: 500,
  });

  return {
    canSend: send,
    canBroadcast: broadcast,
    // Ordinary conversations (direct or group) never need broadcast approval.
    requiresApproval: false,
    recipients: users.map((user) => ({
      id: user.id,
      fullName: user.fullName,
      username: user.username,
      hasPhoto: Boolean(user.profilePhotoUpdatedAt),
      roles: user.roles.map(({ role }) => role.name),
      isPfExecutive: isPfExecutive(user.roles.map(({ role }) => role.name)),
    })),
  };
}

async function assertRecipientsAllowed(
  actorId: string,
  permissions: MessagingPermissionSet,
  participantIds: string[],
) {
  const uniqueIds = [...new Set(participantIds.filter((id) => id && id !== actorId))];
  if (uniqueIds.length === 0) {
    throw new MessagingError("Choose at least one recipient.", 400, "NO_RECIPIENTS");
  }
  const users = await prisma.user.findMany({
    where: { id: { in: uniqueIds }, status: "ACTIVE" },
    select: {
      id: true,
      roles: {
        select: {
          role: {
            select: {
              name: true,
              permissions: { select: { permission: { select: { key: true } } } },
            },
          },
        },
      },
    },
  });
  if (users.length !== uniqueIds.length) {
    throw new MessagingError(
      "One or more selected recipients do not exist or are not active.",
      400,
      "INVALID_RECIPIENT",
    );
  }
  const systemAdministrator = users.find((user) =>
    user.roles.some(({ role }) => role.name === "System Administrator"),
  );
  if (systemAdministrator) {
    throw new MessagingError(
      "System Administrator accounts cannot receive institutional messages.",
      403,
      "RECIPIENT_NOT_ALLOWED",
    );
  }
  const cannotRead = users.find(
    (user) =>
      !user.roles.some(({ role }) =>
        role.permissions.some(({ permission }) => permission.key === "messages:read"),
      ),
  );
  if (cannotRead) {
    throw new MessagingError(
      "One or more selected recipients cannot receive messages.",
      400,
      "INVALID_RECIPIENT",
    );
  }
  if (!canBroadcast(permissions) && !requiresBroadcastApproval(permissions)) {
    const invalid = users.find(
      (user) => !isPfExecutive(user.roles.map(({ role }) => role.name)),
    );
    if (invalid) {
      throw new MessagingError(
        "Your role may only message Peace Forum executives.",
        403,
        "RECIPIENT_NOT_ALLOWED",
      );
    }
  }
  return uniqueIds;
}

export async function createConversation(
  actorId: string,
  permissions: MessagingPermissionSet,
  input: {
    type: "DIRECT" | "GROUP";
    title?: string;
    participantIds: string[];
    membersVisibleToMembers?: boolean;
  },
) {
  if (!canSendMessages(permissions)) {
    throw new MessagingError("You are not authorized to send messages.", 403, "MESSAGES_FORBIDDEN");
  }
  const participantIds = await assertRecipientsAllowed(
    actorId,
    permissions,
    input.participantIds,
  );
  if (input.type === "DIRECT" && participantIds.length !== 1) {
    throw new MessagingError(
      "A direct conversation needs exactly one recipient.",
      400,
      "INVALID_CONVERSATION",
    );
  }
  if (input.type === "GROUP" && participantIds.length < 2) {
    throw new MessagingError(
      "A group conversation needs at least two recipients.",
      400,
      "INVALID_CONVERSATION",
    );
  }
  const title = input.title?.trim();
  if (input.type === "GROUP" && !title) {
    throw new MessagingError("Give the group a name.", 400, "TITLE_REQUIRED");
  }

  const membersVisibleToMembers =
    input.type === "GROUP" ? (input.membersVisibleToMembers ?? true) : true;

  if (input.type === "DIRECT") {
    const existing = await prisma.conversation.findFirst({
      where: {
        type: "DIRECT",
        AND: [
          { participants: { some: { userId: actorId } } },
          { participants: { some: { userId: participantIds[0] } } },
        ],
      },
      include: conversationInclude,
    });
    if (existing && existing.participants.length === 2) {
      return {
        conversation: {
          ...existing,
          ...buildConversationVisibilityForViewer(existing, actorId, true),
        },
        existing: true,
      };
    }
  }

  const conversation = await prisma.$transaction(async (tx) => {
    const created = await tx.conversation.create({
      data: {
        type: input.type,
        title: input.type === "GROUP" ? title : null,
        createdById: actorId,
        participants: {
          create: [
            { userId: actorId, isAdmin: true },
            ...participantIds.map((userId) => ({ userId })),
          ],
        },
      },
      include: conversationInclude,
    });
    await tx.auditLog.create({
      data: {
        actorId,
        action: input.type === "GROUP" ? "CONVERSATION_CREATED" : "DIRECT_CONVERSATION_CREATED",
        entityType: "Conversation",
        entityId: created.id,
        detail: {
          type: input.type,
          participantCount: participantIds.length + 1,
          ...(input.type === "GROUP" ? { membersVisibleToMembers } : {}),
        },
      },
    });
    return created;
  });

  if (input.type === "GROUP") {
    getVisibilityCache().set(conversation.id, membersVisibleToMembers);
  }

  return {
    conversation: {
      ...conversation,
      ...buildConversationVisibilityForViewer(conversation, actorId, membersVisibleToMembers),
    },
    existing: false,
  };
}

export async function addConversationParticipants(
  actorId: string,
  permissions: MessagingPermissionSet,
  conversationId: string,
  participantIds: string[],
) {
  if (!canSendMessages(permissions)) {
    throw new MessagingError("You are not authorized to send messages.", 403, "MESSAGES_FORBIDDEN");
  }
  const conversation = await loadConversationForUser(conversationId, actorId);
  if (conversation.type !== "GROUP") {
    throw new MessagingError(
      "Members can only be added to group conversations.",
      400,
      "INVALID_CONVERSATION",
    );
  }
  const actorMembership = conversation.participants.find(
    (participant) => participant.userId === actorId,
  );
  if (!actorMembership?.isAdmin) {
    throw new MessagingError(
      "Only a group administrator can add members.",
      403,
      "MESSAGES_FORBIDDEN",
    );
  }
  const validIds = await assertRecipientsAllowed(actorId, permissions, participantIds);
  const visibilityMap = await resolveConversationVisibilityMap([conversationId]);
  const membersVisibleToMembers = visibilityMap.get(conversationId) ?? true;
  const existingIds = new Set(conversation.participants.map((participant) => participant.userId));
  const newIds = validIds.filter((id) => !existingIds.has(id));
  if (newIds.length === 0) {
    return {
      conversation: {
        ...conversation,
        ...buildConversationVisibilityForViewer(conversation, actorId, membersVisibleToMembers),
      },
      added: [],
    };
  }
  const updated = await prisma.$transaction(async (tx) => {
    await tx.conversationParticipant.createMany({
      data: newIds.map((userId) => ({ conversationId, userId })),
      skipDuplicates: true,
    });
    await tx.auditLog.create({
      data: {
        actorId,
        action: "CONVERSATION_PARTICIPANTS_ADDED",
        entityType: "Conversation",
        entityId: conversationId,
        detail: { addedUserIds: newIds, addedCount: newIds.length },
      },
    });
    for (const userId of newIds) {
      await enqueueNotification(tx, {
        dedupeKey: `chat-member-added:${conversationId}:${userId}`,
        recipientId: userId,
        title: "Added to a group conversation",
        message: `You were added to "${conversation.title ?? "a group conversation"}".`,
      });
    }
    return tx.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      include: conversationInclude,
    });
  });
  await processNotificationOutbox();
  return {
    conversation: {
      ...updated,
      ...buildConversationVisibilityForViewer(updated, actorId, membersVisibleToMembers),
    },
    added: newIds,
  };
}

export async function setConversationMemberVisibility(
  actorId: string,
  permissions: MessagingPermissionSet,
  conversationId: string,
  membersVisibleToMembers: boolean,
) {
  if (!canSendMessages(permissions)) {
    throw new MessagingError("You are not authorized to send messages.", 403, "MESSAGES_FORBIDDEN");
  }
  const conversation = await loadConversationForUser(conversationId, actorId);
  if (conversation.type !== "GROUP") {
    throw new MessagingError(
      "Member visibility permissions apply only to group conversations.",
      400,
      "INVALID_CONVERSATION",
    );
  }
  const actorMembership = conversation.participants.find(
    (participant) => participant.userId === actorId,
  );
  if (!actorMembership?.isAdmin) {
    throw new MessagingError(
      "Only a group administrator can change member visibility permissions.",
      403,
      "MESSAGES_FORBIDDEN",
    );
  }

  await prisma.auditLog.create({
    data: {
      actorId,
      action: "CONVERSATION_PERMISSIONS_UPDATED",
      entityType: "Conversation",
      entityId: conversationId,
      detail: {
        type: conversation.type,
        title: conversation.title ?? null,
        membersVisibleToMembers,
      },
    },
  });
  getVisibilityCache().set(conversationId, membersVisibleToMembers);

  return {
    ok: true,
    ...buildConversationVisibilityForViewer(conversation, actorId, membersVisibleToMembers),
  };
}

function decodeAttachment(file: {
  fileName: string;
  mimeType: string;
  contentBase64: string;
}) {
  if (!(chatAttachmentMimeTypes as readonly string[]).includes(file.mimeType)) {
    throw new MessagingError(
      `The file type "${file.mimeType}" is not supported.`,
      400,
      "INVALID_ATTACHMENT",
    );
  }
  const content = file.contentBase64.replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) {
    throw new MessagingError(
      `Attachment "${file.fileName}" is not valid base64.`,
      400,
      "INVALID_ATTACHMENT",
    );
  }
  const data = Buffer.from(content, "base64");
  if (data.length === 0 || data.length > MAX_ATTACHMENT_BYTES) {
    throw new MessagingError(
      `Attachment "${file.fileName}" must be between 1 byte and 5 MB.`,
      400,
      "INVALID_ATTACHMENT",
    );
  }
  return {
    fileName: file.fileName.trim().slice(0, 255),
    mimeType: file.mimeType,
    size: data.length,
    data,
  };
}

async function notifyApprovers(
  tx: Prisma.TransactionClient,
  messageId: string,
  senderName: string,
  preview: string,
) {
  const approvers = await tx.user.findMany({
    where: {
      status: "ACTIVE",
      roles: {
        some: {
          role: {
            permissions: { some: { permission: { key: "messages:approve" } } },
          },
        },
      },
    },
    select: { id: true },
  });
  for (const approver of approvers) {
    await enqueueNotification(tx, {
      dedupeKey: `chat-approval-request:${messageId}:${approver.id}`,
      recipientId: approver.id,
      title: "Message approval required",
      message: `${senderName}: ${preview}`,
    });
  }
}

async function notifyParticipants(
  tx: Prisma.TransactionClient,
  conversationId: string,
  senderId: string,
  senderName: string,
  messageId: string,
  preview: string,
) {
  const participants = await tx.conversationParticipant.findMany({
    where: { conversationId, userId: { not: senderId } },
    select: { userId: true },
  });
  for (const participant of participants) {
    await enqueueNotification(tx, {
      dedupeKey: `chat-message:${messageId}:${participant.userId}`,
      recipientId: participant.userId,
      title: "New message",
      message: `${senderName}: ${preview}`,
    });
  }
}

export async function sendChatMessage(
  actorId: string,
  permissions: MessagingPermissionSet,
  conversationId: string,
  input: {
    body?: string;
    replyToId?: string;
    attachments?: Array<{ fileName: string; mimeType: string; contentBase64: string }>;
  },
) {
  if (!canSendMessages(permissions)) {
    throw new MessagingError("You are not authorized to send messages.", 403, "MESSAGES_FORBIDDEN");
  }
  // Backend membership check: only conversation participants can send.
  await loadConversationForUser(conversationId, actorId);
  const body = input.body?.trim() ?? "";
  const attachments = (input.attachments ?? []).map(decodeAttachment);
  if (attachments.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    throw new MessagingError("Attach at most five files.", 400, "TOO_MANY_ATTACHMENTS");
  }
  if (!body && attachments.length === 0) {
    throw new MessagingError("Write a message or attach a file.", 400, "EMPTY_MESSAGE");
  }

  if (input.replyToId) {
    const reply = await prisma.chatMessage.findFirst({
      where: { id: input.replyToId, conversationId },
      select: { id: true },
    });
    if (!reply) {
      throw new MessagingError("The message you replied to no longer exists.", 404, "REPLY_NOT_FOUND");
    }
  }

  const sender = await prisma.user.findUniqueOrThrow({
    where: { id: actorId },
    select: { fullName: true },
  });

  // Group and direct conversations are ordinary chat: every member can send
  // without Peace Forum President approval. Broadcast announcements keep their
  // separate approval flow (listPendingApprovals/decidePendingMessage).
  const approvalRequired = false;
  const status: ChatMessageStatus = approvalRequired ? "PENDING" : "APPROVED";
  const preview = body || attachments[0]?.fileName || "Attachment";

  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.chatMessage.create({
      data: {
        conversationId,
        senderId: actorId,
        body: body || preview,
        replyToId: input.replyToId ?? null,
        status,
        ...(attachments.length
          ? {
              attachments: {
                create: attachments.map((attachment) => ({
                  fileName: attachment.fileName,
                  mimeType: attachment.mimeType,
                  size: attachment.size,
                  data: attachment.data,
                })),
              },
            }
          : {}),
      },
      include: messageInclude,
    });
    await tx.conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    });
    // Requirement: sending/delivering a message never marks it read. Only the
    // recipient's explicit `markConversationRead` (opening/viewing) advances
    // lastReadAt. Sender/recipient read states remain independent.
    await tx.auditLog.create({
      data: {
        actorId,
        action: approvalRequired ? "CHAT_MESSAGE_SUBMITTED_FOR_APPROVAL" : "CHAT_MESSAGE_SENT",
        entityType: "ChatMessage",
        entityId: created.id,
        detail: { conversationId, status },
      },
    });
    if (approvalRequired) {
      await enqueueNotification(tx, {
        dedupeKey: `chat-message-sent:${created.id}:${actorId}`,
        recipientId: actorId,
        title: "Message submitted for approval",
        message: `Your message "${preview.slice(0, 80)}" was submitted for approval.`,
      });
      await notifyApprovers(tx, created.id, sender.fullName, preview);
    } else {
      await notifyParticipants(
        tx,
        conversationId,
        actorId,
        sender.fullName,
        created.id,
        preview,
      );
    }
    return created;
  });
  await processNotificationOutbox();

  return serializeMessage(message);
}

export async function markConversationRead(userId: string, conversationId: string) {
  await loadConversationForUser(conversationId, userId);
  await prisma.conversationParticipant.update({
    where: { conversationId_userId: { conversationId, userId } },
    data: { lastReadAt: new Date() },
  });
  return { ok: true };
}

export async function listPendingApprovals() {
  const messages = await prisma.chatMessage.findMany({
    where: { status: "PENDING" },
    include: {
      ...messageInclude,
      conversation: {
        select: {
          id: true,
          title: true,
          type: true,
          participants: {
            select: { user: { select: personSelect } },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  return messages.map((message) => ({
    ...serializeMessage(message),
    conversation: {
      id: message.conversation.id,
      title: message.conversation.title,
      type: message.conversation.type,
      participantNames: message.conversation.participants.map(
        (participant) => participant.user.fullName,
      ),
    },
  }));
}

export async function decidePendingMessage(
  actorId: string,
  messageId: string,
  action: "APPROVE" | "REJECT" | "RETURN",
  reason?: string,
) {
  const message = await prisma.chatMessage.findUnique({
    where: { id: messageId },
    include: {
      ...messageInclude,
      conversation: { select: { id: true } },
    },
  });
  if (!message) {
    throw new MessagingError("Message not found.", 404, "MESSAGE_NOT_FOUND");
  }
  if (message.status !== "PENDING") {
    throw new MessagingError("This message is no longer awaiting approval.", 409, "NOT_PENDING");
  }
  const cleanReason = reason?.trim();
  if ((action === "REJECT" || action === "RETURN") && !cleanReason) {
    throw new MessagingError(
      "A reason is required when rejecting or returning a message.",
      400,
      "REASON_REQUIRED",
    );
  }

  const status: ChatMessageStatus =
    action === "APPROVE" ? "APPROVED" : action === "REJECT" ? "REJECTED" : "RETURNED";
  const senderName = message.sender.fullName;

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.chatMessage.update({
      where: { id: messageId },
      data: {
        status,
        approvalReason: cleanReason ?? null,
        approvedById: actorId,
        approvedAt: new Date(),
      },
      include: messageInclude,
    });
    await tx.auditLog.create({
      data: {
        actorId,
        action: `CHAT_MESSAGE_${status}`,
        entityType: "ChatMessage",
        entityId: messageId,
        detail: { conversationId: message.conversationId, reason: cleanReason ?? null },
      },
    });
    await enqueueNotification(tx, {
      dedupeKey: `chat-approval-decision:${messageId}:${status}`,
      recipientId: message.senderId,
      title:
        status === "APPROVED"
          ? "Message approved"
          : status === "REJECTED"
            ? "Message rejected"
            : "Message returned for changes",
      message:
        status === "APPROVED"
          ? `Your message "${message.body.slice(0, 80)}" was approved and delivered.`
          : `Your message "${message.body.slice(0, 80)}" was ${
              status === "REJECTED" ? "rejected" : "returned"
            }: ${cleanReason}`,
    });
    if (status === "APPROVED") {
      await notifyParticipants(
        tx,
        message.conversationId,
        message.senderId,
        senderName,
        message.id,
        message.body,
      );
    }
    return result;
  });
  await processNotificationOutbox();

  return serializeMessage(updated);
}

export async function getChatAttachment(
  userId: string,
  permissions: MessagingPermissionSet,
  attachmentId: string,
) {
  const attachment = await prisma.chatAttachment.findUnique({
    where: { id: attachmentId },
    include: {
      message: {
        include: {
          conversation: {
            select: { id: true, participants: { select: { userId: true } } },
          },
        },
      },
    },
  });
  if (!attachment) {
    throw new MessagingError("Attachment not found.", 404, "ATTACHMENT_NOT_FOUND");
  }
  const isParticipant = attachment.message.conversation.participants.some(
    (participant) => participant.userId === userId,
  );
  if (!isParticipant) {
    throw new MessagingError("Attachment not found.", 404, "ATTACHMENT_NOT_FOUND");
  }
  const isApprover = canApproveMessages(permissions);
  const visible =
    attachment.message.status === "APPROVED" ||
    attachment.message.senderId === userId ||
    (isApprover && attachment.message.status === "PENDING");
  if (!visible) {
    throw new MessagingError("Attachment not found.", 404, "ATTACHMENT_NOT_FOUND");
  }
  return attachment;
}
