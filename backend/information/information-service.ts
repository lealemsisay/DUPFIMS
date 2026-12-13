import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import {
  enqueueNotification,
  processNotificationOutbox,
} from "../notifications/notification-repository";
import {
  PEACE_FORUM_INFORMATION_ROLES,
  canForwardInformation,
  canSubmitToCampus,
  canUniversityApproveInformation,
  getInformationActor,
  isPeaceForumMember,
  isUniversityLeadership,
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
  type ForwardInformationInput,
  type InformationQuery,
  type ReviewInformationInput,
  type UniversityApproveInformationInput,
  type UpdateInformationInput,
} from "./information-validation";

const personSelect = { id: true, fullName: true, username: true } as const;

const submissionInclude = {
  campus: { select: { id: true, name: true, code: true } },
  createdBy: { select: personSelect },
  approvedBy: { select: personSelect },
  forwardedBy: { select: personSelect },
  presidentApprovedBy: { select: personSelect },
} satisfies Prisma.InformationSubmissionInclude;

const decisionTitles = {
  APPROVED: "Your information was approved",
  REJECTED: "Your information was rejected",
  RETURNED: "Your information was returned for correction",
  DETAILS_REQUESTED: "More details were requested on your information",
} as const;

async function findVisible(actor: InformationActor, id: string) {
  const submission = await prisma.informationSubmission.findFirst({
    where: { id, ...visibilityFilter(actor) },
    include: submissionInclude,
  });
  if (!submission) {
    throw new InformationModuleError(
      "Information submission not found.",
      404,
      "INFORMATION_NOT_FOUND",
    );
  }
  return submission;
}

// When new information is submitted/resubmitted, notify Peace Forum President,
// all Peace Forum Vice Presidents, Secretary, approved Peace Forum executive
// members, and President's Representatives — strictly excluding System
// Administrator and unrelated university leadership.
async function peaceForumNotificationRecipientIds(
  tx: Prisma.TransactionClient,
  excludeUserId: string,
) {
  const recipients = await tx.user.findMany({
    where: {
      status: "ACTIVE",
      id: { not: excludeUserId },
      AND: [
        {
          roles: {
            some: {
              role: { name: { in: [...PEACE_FORUM_INFORMATION_ROLES] } },
            },
          },
        },
        {
          roles: {
            none: { role: { name: "System Administrator" } },
          },
        },
      ],
    },
    select: { id: true },
  });
  return recipients.map((recipient) => recipient.id);
}

async function activeRoleUserIds(
  tx: Prisma.TransactionClient,
  roleNames: string[],
  excludeUserId?: string,
) {
  const users = await tx.user.findMany({
    where: {
      status: "ACTIVE",
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
      AND: [
        {
          roles: {
            some: { role: { name: { in: roleNames } } },
          },
        },
        {
          roles: {
            none: { role: { name: "System Administrator" } },
          },
        },
      ],
    },
    select: { id: true },
  });
  return users.map((user) => user.id);
}

export async function getOptions(actorId: string) {
  const actor = await getInformationActor(actorId);
  requireInformationAccess(actor);
  const allCampuses =
    actor.campusIds === null ||
    actor.permissions.has("information:review") ||
    isUniversityLeadership(actor);
  const campuses = await prisma.campus.findMany({
    where: allCampuses
      ? { isActive: true }
      : { id: { in: actor.campusIds ?? [] }, isActive: true },
    select: { id: true, name: true, code: true },
    orderBy: { name: "asc" },
  });
  return {
    categories: [...informationCategories],
    priorities: [...informationPriorities],
    campuses,
    canReview: isPeaceForumMember(actor) && actor.permissions.has("information:review"),
    canSubmit: isPeaceForumMember(actor) && actor.permissions.has("information:submit"),
    canForward: canForwardInformation(actor),
    canUniversityApprove: canUniversityApproveInformation(actor),
    isLeadershipView: isUniversityLeadership(actor),
  };
}

export async function listSubmissions(actorId: string, query: InformationQuery) {
  const actor = await getInformationActor(actorId);
  requireInformationAccess(actor);
  const base = visibilityFilter(actor);

  const where: Prisma.InformationSubmissionWhereInput = {
    ...base,
    ...(query.scope === "mine" ? { createdById: actor.id } : {}),
    ...(query.scope === "forwarded" ? { forwardedToLeadership: true } : {}),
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
  const history = await prisma.informationHistory.findMany({
    where: { submissionId: id },
    include: { actor: { select: personSelect } },
    orderBy: { createdAt: "asc" },
  });
  return { ...submission, history };
}

export async function createSubmission(actorId: string, input: CreateInformationInput) {
  const actor = await getInformationActor(actorId);
  if (!isPeaceForumMember(actor)) {
    throw new InformationModuleError(
      "Only Peace Forum members may submit information.",
      403,
      "INFORMATION_PERMISSION_DENIED",
    );
  }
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

  const created = await prisma.$transaction(async (tx) => {
    const submission = await tx.informationSubmission.create({
      data: { ...input, createdById: actorId },
      include: submissionInclude,
    });
    await tx.informationHistory.create({
      data: {
        submissionId: submission.id,
        actorId,
        action: "SUBMITTED",
        detail: {
          category: input.category,
          priority: input.priority,
          campusId: input.campusId,
        },
      },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        campusId: input.campusId,
        action: "INFORMATION_SUBMITTED",
        entityType: "InformationSubmission",
        entityId: submission.id,
        detail: {
          title: submission.title,
          category: input.category,
          priority: input.priority,
        },
      },
    });
    const recipientIds = await peaceForumNotificationRecipientIds(tx, actorId);
    for (const recipientId of recipientIds) {
      await enqueueNotification(tx, {
        dedupeKey: `information:${submission.id}:submitted:${recipientId}`,
        recipientId,
        title: "New Peace Forum information submitted",
        message: `${submission.createdBy.fullName} submitted "${submission.title}" (${submission.campus.name}).`,
      });
    }
    return submission;
  });
  await processNotificationOutbox();
  return created;
}

export async function updateSubmission(
  actorId: string,
  id: string,
  input: UpdateInformationInput,
) {
  const actor = await getInformationActor(actorId);
  if (!isPeaceForumMember(actor)) {
    throw new InformationModuleError(
      "Only Peace Forum members may edit information submissions.",
      403,
      "INFORMATION_PERMISSION_DENIED",
    );
  }
  requireInformationPermission(actor, "information:submit");
  const existing = await findVisible(actor, id);
  if (existing.createdById !== actorId) {
    throw new InformationModuleError(
      "Only the submitter can edit this item.",
      403,
      "NOT_SUBMITTER",
    );
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.informationSubmission.updateMany({
      where: {
        id,
        createdById: actorId,
        status: { in: ["RETURNED", "DETAILS_REQUESTED"] },
      },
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
        detail: { title: input.title },
      },
    });
    const recipientIds = await peaceForumNotificationRecipientIds(tx, actorId);
    const stamp = Date.now();
    for (const recipientId of recipientIds) {
      await enqueueNotification(tx, {
        dedupeKey: `information:${id}:resubmitted:${stamp}:${recipientId}`,
        recipientId,
        title: "Peace Forum information resubmitted",
        message: `${existing.createdBy.fullName} resubmitted "${input.title}".`,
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
  if (!isPeaceForumMember(actor)) {
    throw new InformationModuleError(
      "Only authorized Peace Forum reviewers can review internal submissions.",
      403,
      "INFORMATION_PERMISSION_DENIED",
    );
  }
  requireInformationPermission(actor, "information:review");
  const existing = await findVisible(actor, id);

  const reviewed = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const result = await tx.informationSubmission.updateMany({
      where: { id, status: "PENDING" },
      data: {
        status: input.decision,
        ...(input.decision === "APPROVED"
          ? { approvedById: actorId, approvedAt: now }
          : {}),
      },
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
        detail: {
          title: existing.title,
          decision: input.decision,
          note: input.note ?? null,
        },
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
  if (!canForwardInformation(actor)) {
    throw new InformationModuleError(
      "Only the Peace Forum President may forward approved information to university leadership.",
      403,
      "INFORMATION_FORWARD_DENIED",
    );
  }
  const existing = await findVisible(actor, id);
  if (existing.forwardedToLeadership) {
    throw new InformationModuleError(
      "This information has already been forwarded to university leadership.",
      409,
      "ALREADY_FORWARDED",
    );
  }
  if (existing.status !== "APPROVED") {
    throw new InformationModuleError(
      "Only Peace Forum approved information can be forwarded to university leadership.",
      409,
      "INVALID_STATUS",
    );
  }

  const forwarded = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const updated = await tx.informationSubmission.update({
      where: { id },
      data: {
        forwardedToLeadership: true,
        forwardedAt: now,
        forwardedById: actorId,
        forwardNote: input.note?.trim() || null,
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
        detail: {
          title: existing.title,
          note: input.note?.trim() || null,
        },
      },
    });

    const presidentIds = await activeRoleUserIds(tx, ["University President"]);
    for (const presidentId of presidentIds) {
      await enqueueNotification(tx, {
        dedupeKey: `information:${id}:forwarded:${presidentId}`,
        recipientId: presidentId,
        title: "Information forwarded by Peace Forum President",
        message: input.note?.trim()
          ? `"${existing.title}" was forwarded for university leadership review: ${input.note.trim()}`
          : `"${existing.title}" was formally forwarded for university leadership review.`,
      });
    }
    return updated;
  });
  await processNotificationOutbox();
  return forwarded;
}

export async function universityApproveSubmission(
  actorId: string,
  id: string,
  input: UniversityApproveInformationInput,
) {
  const actor = await getInformationActor(actorId);
  if (!canUniversityApproveInformation(actor)) {
    throw new InformationModuleError(
      "Only the University President may approve and distribute forwarded information.",
      403,
      "INFORMATION_APPROVE_DENIED",
    );
  }
  const existing = await findVisible(actor, id);
  if (!existing.forwardedToLeadership) {
    throw new InformationModuleError(
      "Only formally forwarded information can be approved by university leadership.",
      409,
      "NOT_FORWARDED",
    );
  }
  if (existing.presidentApprovedAt) {
    throw new InformationModuleError(
      "This forwarded information has already been approved and distributed.",
      409,
      "ALREADY_APPROVED",
    );
  }

  const approved = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const updated = await tx.informationSubmission.update({
      where: { id },
      data: {
        status: "ACTIONED",
        presidentApprovedAt: now,
        presidentApprovedById: actorId,
        presidentApprovalNote: input.note?.trim() || null,
      },
      include: submissionInclude,
    });
    await tx.informationHistory.create({
      data: {
        submissionId: id,
        actorId,
        action: "UNIVERSITY_PRESIDENT_APPROVED",
        detail: { note: input.note?.trim() || null },
      },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        campusId: existing.campusId,
        action: "INFORMATION_UNIVERSITY_APPROVED",
        entityType: "InformationSubmission",
        entityId: id,
        detail: {
          title: existing.title,
          note: input.note?.trim() || null,
        },
      },
    });

    // Distribute to intended University President, University Vice Presidents,
    // President's Office Chairman, and Peace Forum President — strictly
    // excluding System Administrator.
    const recipientIds = await activeRoleUserIds(tx, [
      "University President",
      "University Vice President",
      "President's Office Chairman",
      "Peace Forum President",
    ]);
    for (const recipientId of recipientIds) {
      await enqueueNotification(tx, {
        dedupeKey: `information:${id}:university-approved:${recipientId}`,
        recipientId,
        title: "Forwarded information approved and distributed",
        message: input.note?.trim()
          ? `"${existing.title}" was approved by the University President: ${input.note.trim()}`
          : `"${existing.title}" was approved by the University President and distributed to university leadership.`,
      });
    }
    return updated;
  });
  await processNotificationOutbox();
  return approved;
}