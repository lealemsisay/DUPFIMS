import { Router, type NextFunction, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { z, ZodError } from "zod";
import {
  MessagingError,
  addConversationParticipants,
  canApproveMessages,
  createConversation,
  decidePendingMessage,
  getChatAttachment,
  getConversation,
  listConversations,
  listPendingApprovals,
  listRecipients,
  markConversationRead,
  sendChatMessage,
  setConversationMemberVisibility,
} from "./messaging-service";
import {
  declineCall,
  getActiveCallsForUser,
  getSignalsForUser,
  joinCall,
  leaveCall,
  listCallHistoryForConversations,
  relayWebRtcSignal,
  startOrJoinConversationCall,
  subscribeToCallEvents,
  updateCallMediaState,
} from "./call-service";

type MessagingMiddleware = {
  requireSession: (request: Request, response: Response, next: NextFunction) => void;
  requirePasswordChanged: (request: Request, response: Response, next: NextFunction) => void;
  requireSameOrigin: (request: Request, response: Response, next: NextFunction) => void;
};

function paramValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function permissionSet(request: Request) {
  return new Set(
    request.authenticatedUser?.roles.flatMap(({ permissions }) => permissions) ?? [],
  );
}

function requireMessagingPermission(request: Request, key: string) {
  if (!permissionSet(request).has(key)) {
    throw new MessagingError("You are not authorized to use messaging.", 403, "MESSAGES_FORBIDDEN");
  }
}

const attachmentSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(160),
  contentBase64: z.string().min(1).max(7_000_000),
});

const conversationSchema = z.object({
  type: z.enum(["DIRECT", "GROUP"]).default("DIRECT"),
  title: z.string().trim().max(120).optional(),
  participantIds: z.array(z.string().trim().min(1).max(64)).min(1).max(500),
  membersVisibleToMembers: z.boolean().optional(),
});

const conversationPermissionsSchema = z.object({
  membersVisibleToMembers: z.boolean(),
});

const sendSchema = z.object({
  body: z.string().max(5000).optional(),
  replyToId: z.string().trim().max(64).optional(),
  attachments: z.array(attachmentSchema).max(5).optional(),
});

const approvalSchema = z.object({
  action: z.enum(["APPROVE", "REJECT", "RETURN"]),
  reason: z.string().trim().max(1000).optional(),
});

const startCallSchema = z.object({
  mode: z.enum(["AUDIO", "VIDEO"]),
  audioEnabled: z.boolean().optional(),
  videoEnabled: z.boolean().optional(),
});

const joinCallSchema = z.object({
  audioEnabled: z.boolean().optional(),
  videoEnabled: z.boolean().optional(),
});

const callMediaSchema = z.object({
  audioEnabled: z.boolean().optional(),
  videoEnabled: z.boolean().optional(),
});

const callSignalSchema = z.object({
  toUserId: z.string().trim().min(1).max(64),
  kind: z.enum(["offer", "answer", "ice-candidate"]),
  payload: z.record(z.string(), z.unknown()),
});

export function createMessagingRouter(middleware: MessagingMiddleware) {
  const router = Router();
  router.use(middleware.requireSession, middleware.requirePasswordChanged);

  function run(
    handler: (request: Request, response: Response) => Promise<void> | void,
  ) {
    return async (request: Request, response: Response, next: NextFunction) => {
      try {
        await handler(request, response);
      } catch (error) {
        if (error instanceof ZodError) {
          response.status(400).json({
            error: error.issues[0]?.message ?? "Invalid messaging request.",
            code: "VALIDATION_FAILED",
          });
          return;
        }
        if (error instanceof MessagingError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (error.code === "P2025") {
            response.status(404).json({
              error: "The requested conversation or message no longer exists.",
              code: "NOT_FOUND",
            });
            return;
          }
        }
        next(error);
      }
    };
  }

  router.get(
    "/recipients",
    run(async (request, response) => {
      // Recipient discovery only needs an authenticated session; the actual
      // send permission is enforced on conversation/message creation.
      response.setHeader("Cache-Control", "private, no-store");
      response.json(await listRecipients(request.authenticatedUser!.id, permissionSet(request)));
    }),
  );

  router.get(
    "/approvals",
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      if (!canApproveMessages(permissionSet(request))) {
        throw new MessagingError(
          "You are not authorized to review message approvals.",
          403,
          "MESSAGES_FORBIDDEN",
        );
      }
      response.setHeader("Cache-Control", "private, no-store");
      response.json({ messages: await listPendingApprovals() });
    }),
  );

  router.get(
    "/conversations",
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      const search =
        typeof request.query.search === "string" ? request.query.search.trim() : undefined;
      response.setHeader("Cache-Control", "private, no-store");
      response.json(
        await listConversations(
          request.authenticatedUser!.id,
          permissionSet(request),
          search,
        ),
      );
    }),
  );

  router.post(
    "/conversations",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:send");
      const input = conversationSchema.parse(request.body);
      response.status(201).json(
        await createConversation(
          request.authenticatedUser!.id,
          permissionSet(request),
          input,
        ),
      );
    }),
  );

  router.get(
    "/conversations/:conversationId",
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      response.setHeader("Cache-Control", "private, no-store");
      const thread = await getConversation(
        request.authenticatedUser!.id,
        paramValue(request.params.conversationId),
      );
      const callHistory = await listCallHistoryForConversations([
        {
          id: thread.id,
          type: thread.type,
          displayName: thread.displayName,
        },
      ]);
      response.json({
        ...thread,
        callHistory: [...callHistory].sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
      });
    }),
  );

  router.get(
    "/history",
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      response.setHeader("Cache-Control", "private, no-store");
      const convList = await listConversations(
        request.authenticatedUser!.id,
        permissionSet(request),
      );
      const allCalls = await listCallHistoryForConversations(
        convList.conversations.map((conversation) => ({
          id: conversation.id,
          type: conversation.type,
          displayName: conversation.displayName,
        })),
      );
      const callsByConversation = new Map<string, number>();
      for (const call of allCalls) {
        callsByConversation.set(
          call.conversationId,
          (callsByConversation.get(call.conversationId) ?? 0) + 1,
        );
      }

      const chats = convList.conversations.map((conversation) => ({
        conversationId: conversation.id,
        type: conversation.type,
        displayName: conversation.displayName,
        memberCount: conversation.memberCount,
        messageCount: conversation.messageCount,
        callCount: callsByConversation.get(conversation.id) ?? 0,
        unreadCount: conversation.unreadCount,
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt,
        lastMessage: conversation.lastMessage,
      }));

      response.json({
        chats,
        calls: allCalls,
        summary: {
          totalChats: chats.length,
          totalMessages: chats.reduce((sum, item) => sum + item.messageCount, 0),
          totalCalls: allCalls.length,
          audioCalls: allCalls.filter((item) => item.mode === "AUDIO").length,
          videoCalls: allCalls.filter((item) => item.mode === "VIDEO").length,
          totalDurationSeconds: allCalls.reduce((sum, item) => sum + item.durationSeconds, 0),
        },
      });
    }),
  );

  router.post(
    "/conversations/:conversationId/messages",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:send");
      const input = sendSchema.parse(request.body);
      response.status(201).json(
        await sendChatMessage(
          request.authenticatedUser!.id,
          permissionSet(request),
          paramValue(request.params.conversationId),
          input,
        ),
      );
    }),
  );

  router.post(
    "/conversations/:conversationId/participants",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:send");
      const input = conversationSchema
        .pick({ participantIds: true })
        .parse(request.body);
      response.status(201).json(
        await addConversationParticipants(
          request.authenticatedUser!.id,
          permissionSet(request),
          paramValue(request.params.conversationId),
          input.participantIds,
        ),
      );
    }),
  );

  router.patch(
    "/conversations/:conversationId/permissions",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:send");
      const input = conversationPermissionsSchema.parse(request.body);
      response.json(
        await setConversationMemberVisibility(
          request.authenticatedUser!.id,
          permissionSet(request),
          paramValue(request.params.conversationId),
          input.membersVisibleToMembers,
        ),
      );
    }),
  );

  router.patch(
    "/conversations/:conversationId/read",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      response.json(
        await markConversationRead(
          request.authenticatedUser!.id,
          paramValue(request.params.conversationId),
        ),
      );
    }),
  );

  router.patch(
    "/messages/:messageId/approval",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:approve");
      const input = approvalSchema.parse(request.body);
      response.json(
        await decidePendingMessage(
          request.authenticatedUser!.id,
          paramValue(request.params.messageId),
          input.action,
          input.reason,
        ),
      );
    }),
  );

  router.get(
    "/attachments/:attachmentId",
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      const attachment = await getChatAttachment(
        request.authenticatedUser!.id,
        permissionSet(request),
        paramValue(request.params.attachmentId),
      );
      response.setHeader("Content-Type", attachment.mimeType);
      response.setHeader(
        "Content-Disposition",
        `attachment; filename="${attachment.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
      );
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Cache-Control", "private, no-store");
      response.send(attachment.data);
    }),
  );

  router.get(
    "/calls/stream",
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      subscribeToCallEvents(request.authenticatedUser!.id, response);
    }),
  );

  router.get(
    "/calls/active",
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      response.setHeader("Cache-Control", "private, no-store");
      response.json({
        calls: getActiveCallsForUser(request.authenticatedUser!.id),
      });
    }),
  );

  router.post(
    "/conversations/:conversationId/calls",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      const input = startCallSchema.parse(request.body ?? {});
      const result = await startOrJoinConversationCall(
        request.authenticatedUser!.id,
        permissionSet(request),
        paramValue(request.params.conversationId),
        input,
      );
      response.status(result.existing ? 200 : 201).json(result);
    }),
  );

  router.post(
    "/calls/:callId/join",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      const input = joinCallSchema.parse(request.body ?? {});
      response.json(
        await joinCall(
          request.authenticatedUser!.id,
          paramValue(request.params.callId),
          input,
        ),
      );
    }),
  );

  router.post(
    "/calls/:callId/decline",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      response.json(
        await declineCall(
          request.authenticatedUser!.id,
          paramValue(request.params.callId),
        ),
      );
    }),
  );

  router.post(
    "/calls/:callId/leave",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      response.json(
        await leaveCall(
          request.authenticatedUser!.id,
          paramValue(request.params.callId),
        ),
      );
    }),
  );

  router.patch(
    "/calls/:callId/media",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      const input = callMediaSchema.parse(request.body ?? {});
      response.json(
        await updateCallMediaState(
          request.authenticatedUser!.id,
          paramValue(request.params.callId),
          input,
        ),
      );
    }),
  );

  router.post(
    "/calls/:callId/signal",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      const input = callSignalSchema.parse(request.body);
      response.json(
        await relayWebRtcSignal(
          request.authenticatedUser!.id,
          paramValue(request.params.callId),
          input,
        ),
      );
    }),
  );

  router.get(
    "/calls/:callId/signals",
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      const afterRaw = typeof request.query.afterSeq === "string" ? Number(request.query.afterSeq) : 0;
      const afterSeq = Number.isFinite(afterRaw) && afterRaw >= 0 ? Math.floor(afterRaw) : 0;
      response.setHeader("Cache-Control", "private, no-store");
      response.json(
        getSignalsForUser(
          request.authenticatedUser!.id,
          paramValue(request.params.callId),
          afterSeq,
        ),
      );
    }),
  );

  return router;
}
