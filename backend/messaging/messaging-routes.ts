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
  getParticipantPhoto,
  getUnreadMessageSummary,
  listConversations,
  listPendingApprovals,
  listRecipients,
  markConversationRead,
  sendChatMessage,
} from "./messaging-service";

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
    "/unread-summary",
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      response.setHeader("Cache-Control", "private, no-store");
      response.json(await getUnreadMessageSummary(request.authenticatedUser!.id));
    }),
  );

  router.get(
    "/participants/:userId/photo",
    run(async (request, response) => {
      requireMessagingPermission(request, "messages:read");
      const photo = await getParticipantPhoto(
        request.authenticatedUser!.id,
        paramValue(request.params.userId),
      );
      response.setHeader("Content-Type", photo.mimeType);
      response.setHeader("Cache-Control", "private, no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      if (photo.updatedAt) {
        response.setHeader("Last-Modified", photo.updatedAt.toUTCString());
      }
      response.send(photo.data);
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
      response.json(
        await getConversation(
          request.authenticatedUser!.id,
          paramValue(request.params.conversationId),
        ),
      );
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

  return router;
}
