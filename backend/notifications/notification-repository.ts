import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";

type NotificationWriter = Prisma.TransactionClient | typeof prisma;

export interface EnqueueNotificationInput {
  dedupeKey: string;
  recipientId: string;
  title: string;
  message?: string | null;
}

export async function enqueueNotification(
  db: NotificationWriter,
  input: EnqueueNotificationInput,
) {
  await db.notificationOutbox.upsert({
    where: { dedupeKey: input.dedupeKey },
    update: {},
    create: {
      dedupeKey: input.dedupeKey,
      recipientId: input.recipientId,
      title: input.title,
      message: input.message ?? null,
      nextAttemptAt: new Date(),
    },
  });
}

export async function processNotificationOutbox(limit = 50) {
  // Allow a small grace window so rows created moments ago are not skipped
  // because of drift between the database clock used for the default
  // `nextAttemptAt` value and the application clock used here.
  const due = await prisma.notificationOutbox.findMany({
    where: {
      status: { in: ["PENDING", "FAILED"] },
      nextAttemptAt: { lte: new Date(Date.now() + 2000) },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit,
    select: {
      id: true,
      dedupeKey: true,
      recipientId: true,
      title: true,
      message: true,
      attempts: true,
    },
  });

  let delivered = 0;
  for (const item of due) {
    try {
      await prisma.$transaction(async (transaction) => {
        await transaction.notification.upsert({
          where: { outboxKey: item.dedupeKey },
          update: {},
          create: {
            outboxKey: item.dedupeKey,
            recipientId: item.recipientId,
            title: item.title,
            message: item.message,
          },
        });
        await transaction.notificationOutbox.update({
          where: { id: item.id },
          data: {
            status: "SENT",
            attempts: item.attempts + 1,
            lastError: null,
            processedAt: new Date(),
          },
        });
      });
      delivered += 1;
    } catch (error) {
      const attempts = item.attempts + 1;
      const retryDelayMs = Math.min(60, 2 ** attempts) * 1000;
      await prisma.notificationOutbox.update({
        where: { id: item.id },
        data: {
          status: "FAILED",
          attempts,
          lastError: String(error).slice(0, 1000),
          nextAttemptAt: new Date(Date.now() + retryDelayMs),
        },
      });
    }
  }

  return { processed: due.length, delivered };
}

export async function listNotifications(recipientId: string) {
  return prisma.notification.findMany({
    where: { recipientId },
    select: {
      id: true,
      title: true,
      message: true,
      readAt: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 100,
  });
}

export async function setNotificationReadState(
  notificationId: string,
  recipientId: string,
  read: boolean,
) {
  const updated = await prisma.notification.updateMany({
    where: { id: notificationId, recipientId },
    data: { readAt: read ? new Date() : null },
  });
  if (updated.count !== 1) return false;
  return true;
}


export async function markAllNotificationsRead(recipientId: string) {
  const result = await prisma.notification.updateMany({
    where: { recipientId, readAt: null },
    data: { readAt: new Date() },
  });
  return result.count;
}