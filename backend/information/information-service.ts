import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import {
  enqueueNotification,
  processNotificationOutbox,
} from "../notifications/notification-repository";
import { pfExecutiveRoleNames } from "../messaging/messaging-service";
import {
  canSubmitToCampus,
  getInformationActor,
  isPeaceForumMember,
  requireInformationAccess,
  requireInformationPermission,
  visibilityFilter,
  type InformationActor,
} from "./information-access";
import { InformationModuleError } from "./information-errors";
import {
  informationCategories,
  informationPriorities,
  type CreateInformationInput,
  type DistributeInformationInput,
  type ForwardInformationInput,
  type InformationQuery,
  type ReviewInformationInput,
  type UpdateInformationInput,
} from "./information-validation";

const submissionInclude = {
  campus: { select: { id: true, name: true, code: true } },
  createdBy: { select: { id: true, fullName: true, username: true } },
  forwardedBy: { select: { id: true, fullName: true, username: true } },
  presidentApprovedBy: { select: { id: true, fullName: true, username: true } },
} satisfies Prisma.InformationSubmissionInclude;

const decisionTitles = {
  APPROVED: "Your information was approved",
  REJECTED: "Your information was rejected",
  RETURNED: "Your information was returned for correction",
  DETAILS_REQUESTED: "More details were requested on your information",
} as const;

const distributionEligibleRoles = [
  "University President",
  "University Vice President",
  "President's Office Chairman",
  "Peace Forum President",
] as const;

async function findVisible(actor: InformationActor, id: string) {
  const submission = await prisma.informationSubmission.findFirst({
    where: { id, ...visibilityFilter(actor) },
    include: submissionInclude,
  });
  if (!submission) {
    throw new InformationModuleError("Information submission not found.", 404, "INFORMATION_NOT_FOUND");
  }
  return submission;
}

async function peaceForumNotificationRecipientIds(tx: Prisma.TransactionClient, excludeUserId: string) {
  const recipients = await tx.user.findMany({
    where: {
      status: "ACTIVE",
      id: { not: excludeUserId },
      roles: {
        some: { role: { name: { in: [...pfExecutiveRoleNames] } } },
        none: { role: { name: "System Administrator" } },
      },
    },
    select: { id: true },
  });
  return recipients.map((recipient) => recipient.id);
}

async function leadershipForwardNotificationIds(tx: Prisma.TransactionClient, excludeUserId: string) {
  const leaders = await tx.user.findMany({
    where: {
      status: "ACTIVE",
      id: { not: excludeUserId },
      roles: {
        some: {
          role: {
            name: { in: ["University President", "President's Office Chairman"] },
          },
        },
        none: { role: { name: "System Administrator" } },
      },
    },
    select: { id: true },
  });
  return leaders.map((leader) => leader.id);
}

export async function getOptions(actorId: string) {
  const actor = await getInformationActor(actorId);
  requireInformationAccess(actor);
  const allCampuses = actor.campusIds === null || actor.permissions.has("information:review");
  const canForward =
    actor.roles.has("Peace Forum President") && actor.permissions.has("information:forward");
  const canDistribute = actor.roles.has("University President");

  const [campuses, distributionRecipients] = await Promise.all([
    prisma.campus.findMany({
      where: allCampuses
        ? { isActive: true }
        : { id: { in: actor.campusIds ?? [] }, isActive: true },
      select: { id: true, name: true, code: true },
      orderBy: { name: "asc" },
    }),
    canDistribute
      ? prisma.user.findMany({
          where: {
            status: "ACTIVE",
            roles: {
              some: { role: { name: { in: [...distributionEligibleRoles] } } },
              none: { role: { name: "System Administrator" } },
            },
          },
          select: {
            id: true,
            fullName: true,
            username: true,
            roles: { select: { role: { select: { name: true } } } },
          },
          orderBy: { fullName: "asc" },
        })
      : Promise.resolve([]),
  ]);

  return {
    categories: [...informationCategories],
    priorities: [...informationPriorities],
    campuses,
    canReview: actor.permissions.has("information:review") && isPeaceForumMember(actor),
    canSubmit: actor.permissions.has("information:submit") && isPeaceForumMember(actor),
    canForward,
    canDistribute,
    isLeadershipViewer: !isPeaceForumMember(actor),
    distributionRecipients: distributionRecipients.map((recipient) => ({
      id: recipient.id,
      fullName: recipient.fullName,
      username: recipient.username,
      roleName: recipient.roles.map(({ role }) => role.name).join(", "),
    })),
  };
}

export async function listSubmissions(actorId: string, query: InformationQuery) {
  const actor = await getInformationActor(actorId);
  requireInformationAccess(actor);
  const base = visibilityFilter(actor);

  const where: Prisma.InformationSubmissionWhereInput = {
    ...base,
    ...(query.scope === "mine" ? { createdById: actor.id } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.category ? { category: query.category } : {}),
    ...(query.priority ? { priority: query.priority } : {}),
    ...(query.campusId ? { campusId: query.campusId } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: "insensitive" } },
            { content: { contains: query.q, mode: "insensitive" } },
            { id: { contains: query.q } },
          ],
        }
      : {}),
  };

  const [items, total, pending, needsAttention, approved] = await Promise.all([
    prisma.informationSubmission.findMany({
      where,
      include: submissionInclude,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.informationSubmission.count({ where }),
    prisma.informationSubmission.count({ where: { ...base, status: "PENDING" } }),
    prisma.informationSubmission.count({
      where: { ...base, status: { in: ["RETURNED", "DETAILS_REQUESTED"] } },
    }),
    prisma.informationSubmission.count({
      where: { ...base, status: { in: ["APPROVED", "ACTIONED"] } },
    }),
  ]);

  return {
    items,
    total,
    page: query.page,
    pageSize: query.pageSize,
    summary: { pending, needsAttention, approved },
  };
}

export async function getSubmission(actorId: string, id: string) {
  const actor = await getInformationActor(actorId);
  requireInformationAccess(actor);
  const submission = await findVisible(actor, id);
  const [history, distributedRecipients] = await Promise.all([
    prisma.informationHistory.findMany({
      where: { submissionId: id },
      include: { actor: { select: { id: true, fullName: true, username: true } } },
      orderBy: { createdAt: "asc" },
    }),
    submission.distributedToUserIds.length > 0
      ? prisma.user.findMany({
          where: {
            id: { in: submission.distributedToUserIds },
            roles: { none: { role: { name: "System Administrator" } } },
          },
          select: {
            id: true,
            fullName: true,
            username: true,
            roles: { select: { role: { select: { name: true } } } },
          },
        })
      : Promise.resolve([]),
  ]);
  return {
    ...submission,
    history,
    distributedRecipients: distributedRecipients.map((recipient) => ({
      id: recipient.id,
      fullName: recipient.fullName,
      username: recipient.username,
      roleName: recipient.roles.map(({ role }) => role.name).join(", "),
    })),
  };
}

export async function createSubmission(actorId: string, input: CreateInformationInput) {
  const actor = await getInformationActor(actorId);
  requireInformationPermission(actor, "information:submit");

  const campus = await prisma.campus.findFirst({
    where: { id: input.campusId, isActive: true },
    select: { id: true },
  });
  if (!campus || !canSubmitToCampus(actor, input.campusId)) {
    throw new InformationModuleError(
      "You cannot submit information for that campus.",
      403,
      "CAMPUS_ACCESS_DENIED",
    );
  }

  const submission = await prisma.$transaction(async (tx) => {
    const created = await tx.informationSubmission.create({
      data: { ...input, createdById: actorId },
      include: submissionInclude,
    });
    await tx.informationHistory.create({
      data: {
        submissionId: created.id,
        actorId,
        action: "SUBMITTED",
        detail: { category: input.category, priority: input.priority, campusId: input.campusId },
      },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        campusId: input.campusId,
        action: "INFORMATION_SUBMITTED",
        entityType: "InformationSubmission",
        entityId: created.id,
      },
    });
    for (const recipientId of await peaceForumNotificationRecipientIds(tx, actorId)) {
      await enqueueNotification(tx, {
        dedupeKey: `information:${created.id}:submitted:${recipientId}`,
        recipientId,
        title: "New Peace Forum information",
        message: created.title,
      });
    }
    return created;
  });

  await processNotificationOutbox();
  return submission;
}

export async function updateSubmission(
  actorId: string,
  id: string,
  input: UpdateInformationInput,
) {
  const actor = await getInformationActor(actorId);
  requireInformationPermission(actor, "information:submit");
  const existing = await findVisible(actor, id);
  if (existing.createdById !== actorId) {
    throw new InformationModuleError("Only the submitter can edit this item.", 403, "NOT_SUBMITTER");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.informationSubmission.updateMany({
      where: { id, createdById: actorId, status: { in: ["RETURNED", "DETAILS_REQUESTED"] } },
      data: { ...input, status: "PENDING" },
    });
    if (result.count !== 1) {
      throw new InformationModuleError(
        "Only returned items, or items needing more details, can be edited.",
        409,
        "INVALID_STATUS",
      );
    }
    await tx.informationHistory.create({
      data: { submissionId: id, actorId, action: "RESUBMITTED" },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        campusId: existing.campusId,
        action: "INFORMATION_RESUBMITTED",
        entityType: "InformationSubmission",
        entityId: id,
      },
    });
    for (const recipientId of await peaceForumNotificationRecipientIds(tx, actorId)) {
      await enqueueNotification(tx, {
        dedupeKey: `information:${id}:resubmitted:${Date.now()}:${recipientId}`,
        recipientId,
        title: "Peace Forum information resubmitted",
        message: existing.title,
      });
    }
    return tx.informationSubmission.findUniqueOrThrow({
      where: { id },
      include: submissionInclude,
    });
  });

  await processNotificationOutbox();
  return updated;
}

export async function reviewSubmission(
  actorId: string,
  id: string,
  input: ReviewInformationInput,
) {
  const actor = await getInformationActor(actorId);
  requireInformationPermission(actor, "information:review");
  if (!isPeaceForumMember(actor)) {
    throw new InformationModuleError(
      "Only authorized Peace Forum reviewers can review submissions.",
      403,
      "INFORMATION_PERMISSION_DENIED",
    );
  }
  const existing = await findVisible(actor, id);

  const reviewed = await prisma.$transaction(async (tx) => {
    const result = await tx.informationSubmission.updateMany({
      where: { id, status: "PENDING" },
      data: { status: input.decision },
    });
    if (result.count !== 1) {
      throw new InformationModuleError(
        "Only pending submissions can be reviewed.",
        409,
        "INVALID_STATUS",
      );
    }
    await tx.informationHistory.create({
      data: {
        submissionId: id,
        actorId,
        action: input.decision,
        detail: { note: input.note ?? null },
      },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        campusId: existing.campusId,
        action: `INFORMATION_${input.decision}`,
        entityType: "InformationSubmission",
        entityId: id,
        detail: { note: input.note ?? null },
      },
    });
    if (existing.createdById !== actorId) {
      await enqueueNotification(tx, {
        dedupeKey: `information:${id}:${input.decision}:${Date.now()}`,
        recipientId: existing.createdById,
        title: decisionTitles[input.decision],
        message: input.note ? `${existing.title}: ${input.note}` : existing.title,
      });
    }
    return tx.informationSubmission.findUniqueOrThrow({
      where: { id },
      include: submissionInclude,
    });
  });

  await processNotificationOutbox();
  return reviewed;
}

export async function forwardSubmission(
  actorId: string,
  id: string,
  input: ForwardInformationInput,
) {
  const actor = await getInformationActor(actorId);
  requireInformationPermission(actor, "information:forward");
  if (!actor.roles.has("Peace Forum President")) {
    throw new InformationModuleError(
      "Only the Peace Forum President may formally forward information to university leadership.",
      403,
      "FORWARD_FORBIDDEN",
    );
  }
  const existing = await findVisible(actor, id);
  if (existing.status !== "APPROVED") {
    throw new InformationModuleError(
      "Only approved Peace Forum information can be forwarded to university leadership.",
      409,
      "INVALID_STATUS",
    );
  }
  if (existing.forwardedAt) {
    throw new InformationModuleError(
      "This information item has already been forwarded to university leadership.",
      409,
      "ALREADY_FORWARDED",
    );
  }

  const forwarded = await prisma.$transaction(async (tx) => {
    const updated = await tx.informationSubmission.update({
      where: { id },
      data: {
        forwardedAt: new Date(),
        forwardedById: actorId,
        forwardNote: input.note?.trim() ? input.note.trim() : null,
      },
      include: submissionInclude,
    });
    await tx.informationHistory.create({
      data: {
        submissionId: id,
        actorId,
        action: "FORWARDED_TO_LEADERSHIP",
        detail: { note: input.note?.trim() || null },
      },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        campusId: existing.campusId,
        action: "INFORMATION_FORWARDED",
        entityType: "InformationSubmission",
        entityId: id,
        detail: { title: existing.title, note: input.note?.trim() || null },
      },
    });
    for (const leaderId of await leadershipForwardNotificationIds(tx, actorId)) {
      await enqueueNotification(tx, {
        dedupeKey: `information:${id}:forwarded:${leaderId}`,
        recipientId: leaderId,
        title: "Peace Forum information forwarded to leadership",
        message: input.note?.trim()
          ? `${existing.title} — ${input.note.trim()}`
          : existing.title,
      });
    }
    return updated;
  });

  await processNotificationOutbox();
  return forwarded;
}

export async function distributeSubmission(
  actorId: string,
  id: string,
  input: DistributeInformationInput,
) {
  const actor = await getInformationActor(actorId);
  requireInformationAccess(actor);
  if (!actor.roles.has("University President")) {
    throw new InformationModuleError(
      "Only the University President may approve and distribute forwarded information.",
      403,
      "DISTRIBUTE_FORBIDDEN",
    );
  }
  const existing = await findVisible(actor, id);
  if (!existing.forwardedAt) {
    throw new InformationModuleError(
      "Only information formally forwarded by the Peace Forum President can be distributed.",
      409,
      "NOT_FORWARDED",
    );
  }
  if (existing.presidentApprovedAt) {
    throw new InformationModuleError(
      "This forwarded information has already been approved and distributed.",
      409,
      "ALREADY_DISTRIBUTED",
    );
  }

  const uniqueRecipientIds = [...new Set(input.recipientIds)];
  const recipients = await prisma.user.findMany({
    where: {
      id: { in: uniqueRecipientIds },
      status: "ACTIVE",
      roles: { none: { role: { name: "System Administrator" } } },
    },
    select: {
      id: true,
      fullName: true,
      roles: { select: { role: { select: { name: true } } } },
    },
  });

  if (recipients.length !== uniqueRecipientIds.length || recipients.length === 0) {
    throw new InformationModuleError(
      "Select valid active recipients (System Administrator accounts cannot receive Information Flow items).",
      400,
      "INVALID_RECIPIENTS",
    );
  }

  const distributedIds = recipients.map((recipient) => recipient.id);

  const approved = await prisma.$transaction(async (tx) => {
    const updated = await tx.informationSubmission.update({
      where: { id },
      data: {
        presidentApprovedAt: new Date(),
        presidentApprovedById: actorId,
        distributedToUserIds: distributedIds,
      },
      include: submissionInclude,
    });
    await tx.informationHistory.create({
      data: {
        submissionId: id,
        actorId,
        action: "PRESIDENT_APPROVED_DISTRIBUTED",
        detail: {
          note: input.note?.trim() || null,
          recipientNames: recipients.map((recipient) => recipient.fullName),
        },
      },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        campusId: existing.campusId,
        action: "INFORMATION_PRESIDENT_APPROVED",
        entityType: "InformationSubmission",
        entityId: id,
        detail: {
          title: existing.title,
          recipientCount: recipients.length,
          recipients: recipients.map((recipient) => recipient.fullName),
        },
      },
    });
    for (const recipient of recipients) {
      if (recipient.id === actorId) continue;
      await enqueueNotification(tx, {
        dedupeKey: `information:${id}:distributed:${recipient.id}`,
        recipientId: recipient.id,
        title: "Forwarded Peace Forum information approved for review",
        message: input.note?.trim()
          ? `${existing.title} — ${input.note.trim()}`
          : existing.title,
      });
    }
    return updated;
  });

  await processNotificationOutbox();
  return approved;
}