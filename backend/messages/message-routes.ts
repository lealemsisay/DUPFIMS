import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { z, ZodError } from "zod";
import { prisma } from "../prisma";
import {
  enqueueNotification,
  processNotificationOutbox,
} from "../notifications/notification-repository";

type MessageMiddleware = {
  requireSession: RequestHandler;
  requirePasswordChanged: RequestHandler;
  requireSameOrigin: RequestHandler;
};

const personSelect = { id: true, fullName: true, username: true } as const;
const messageInclude = {
  sender: { select: personSelect },
  recipient: { select: personSelect },
} as const;

const sendSchema = z.object({
  recipientId: z.string().trim().min(1, "Choose a recipient.").max(64),
  subject: z.string().trim().min(1, "Subject is required.").max(200),
  body: z.string().trim().min(1, "Message is required.").max(5000),
});

const listSchema = z.object({
  box: z.enum(["inbox", "sent"]).default("inbox"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(15),
});

const readSchema = z.object({ read: z.boolean() });

class MessageError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function hasPermission(request: Request, key: string) {
  return Boolean(
    request.authenticatedUser?.roles.some(({ permissions }) =>
      permissions.includes(key),
    ),
  );
}

function requirePermission(request: Request, key: string) {
  if (!hasPermission(request, key)) {
    throw new MessageError("You are not authorized to use messages.", 403);
  }
}

function param(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export function createMessageRouter(middleware: MessageMiddleware) {
  const router = Router();
  router.use(middleware.requireSession, middleware.requirePasswordChanged);

  function run(handler: (request: Request, response: Response) => Promise<void>) {
    return async (request: Request, response: Response, next: NextFunction) => {
      try {
        await handler(request, response);
      } catch (error) {
        if (error instanceof ZodError) {
          response.status(400).json({
            error: error.issues[0]?.message ?? "Invalid message.",
          });
          return;
        }
        if (error instanceof MessageError) {
          response.status(error.status).json({ error: error.message });
          return;
        }
        next(error);
      }
    };
  }

  router.get(
    "/recipients",
    run(async (request, response) => {
      requirePermission(request, "messages:read");
      const me = request.authenticatedUser!.id;
      const canSend = hasPermission(request, "messages:send");
      const recipients = canSend
        ? await prisma.user.findMany({
            where: {
              status: "ACTIVE",
              id: { not: me },
              AND: [
                { roles: { none: { role: { name: "System Administrator" } } } },
                { roles: { some: { role: { permissions: { some: { permission: { key: "messages:read" } } } } } } },
              ],
            },
            select: {
              id: true,
              fullName: true,
              username: true,
              roles: { select: { role: { select: { name: true } } } },
            },
            orderBy: { fullName: "asc" },
          })
        : [];
      response.setHeader("Cache-Control", "private, no-store");
      response.json({
        canSend,
        recipients: recipients.map((user) => ({
          id: user.id,
          fullName: user.fullName,
          username: user.username,
          roles: user.roles.map(({ role }) => role.name),
        })),
      });
    }),
  );

  router.get(
    "/",
    run(async (request, response) => {
      requirePermission(request, "messages:read");
      const me = request.authenticatedUser!.id;
      const query = listSchema.parse(request.query);
      const where =
        query.box === "inbox" ? { recipientId: me } : { senderId: me };
      const [items, total, unread] = await Promise.all([
        prisma.message.findMany({
          where,
          include: messageInclude,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        prisma.message.count({ where }),
        prisma.message.count({ where: { recipientId: me, readAt: null } }),
      ]);
      response.setHeader("Cache-Control", "private, no-store");
      response.json({ items, total, unread, page: query.page, pageSize: query.pageSize });
    }),
  );

  router.get(
    "/:messageId",
    run(async (request, response) => {
      requirePermission(request, "messages:read");
      const me = request.authenticatedUser!.id;
      const id = param(request.params.messageId);
      const message = await prisma.message.findFirst({
        where: { id, OR: [{ senderId: me }, { recipientId: me }] },
        include: messageInclude,
      });
      if (!message) throw new MessageError("Message not found.", 404);
      if (message.recipientId === me && !message.readAt) {
        const readAt = new Date();
        await prisma.message.update({ where: { id }, data: { readAt } });
        message.readAt = readAt;
      }
      response.setHeader("Cache-Control", "private, no-store");
      response.json(message);
    }),
  );

  router.post(
    "/",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requirePermission(request, "messages:send");
      const me = request.authenticatedUser!.id;
      const input = sendSchema.parse(request.body);
      if (input.recipientId === me) {
        throw new MessageError("You cannot send a message to yourself.");
      }
      const recipient = await prisma.user.findFirst({
        where: {
          id: input.recipientId,
          status: "ACTIVE",
          AND: [
            { roles: { none: { role: { name: "System Administrator" } } } },
            { roles: { some: { role: { permissions: { some: { permission: { key: "messages:read" } } } } } } },
          ],
        },
        select: { id: true },
      });
      if (!recipient) {
        throw new MessageError("That recipient cannot receive messages.", 404);
      }
      const sender = await prisma.user.findUniqueOrThrow({
        where: { id: me },
        select: { fullName: true },
      });
      const created = await prisma.$transaction(async (tx) => {
        const message = await tx.message.create({
          data: {
            senderId: me,
            recipientId: input.recipientId,
            subject: input.subject,
            body: input.body,
          },
          include: messageInclude,
        });
        await tx.auditLog.create({
          data: {
            actorId: me,
            action: "MESSAGE_SENT",
            entityType: "Message",
            entityId: message.id,
          },
        });
        await enqueueNotification(tx, {
          dedupeKey: `message:${message.id}`,
          recipientId: input.recipientId,
          title: "New message",
          message: `${sender.fullName}: ${input.subject}`,
        });
        const senderIsPresident = request.authenticatedUser!.roles.some(
          ({ name }) => name === "University President",
        );
        if (!senderIsPresident) {
          await enqueueNotification(tx, {
            dedupeKey: `message:${message.id}:sent`,
            recipientId: me,
            title: "Message sent",
            message: `Your message "${input.subject}" was sent.`,
          });
        }
        return message;
      });
      await processNotificationOutbox();
      response.status(201).json(created);
    }),
  );

  router.patch(
    "/:messageId/read",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      requirePermission(request, "messages:read");
      const me = request.authenticatedUser!.id;
      const { read } = readSchema.parse(request.body);
      const result = await prisma.message.updateMany({
        where: { id: param(request.params.messageId), recipientId: me },
        data: { readAt: read ? new Date() : null },
      });
      if (result.count !== 1) throw new MessageError("Message not found.", 404);
      response.json({ ok: true });
    }),
  );

  return router;
}