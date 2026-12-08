import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { enqueueNotification } from "../notifications/notification-repository";
import {
  canSubmitToCampus,
  getInformationActor,
  requireInformationPermission,
  visibilityFilter,
  type InformationActor,
} from "./information-access";
import { InformationModuleError } from "./information-errors";
import {
  informationCategories,
  informationPriorities,
  type CreateInformationInput,
  type InformationQuery,
  type ReviewInformationInput,
  type UpdateInformationInput,
} from "./information-validation";

const submissionInclude = {
  campus: { select: { id: true, name: true, code: true } },
  createdBy: { select: { id: true, fullName: true, username: true } },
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
    throw new InformationModuleError("Information submission not found.", 404, "INFORMATION_NOT_FOUND");
  }
  return submission;
}

async function reviewerIds(tx: Prisma.TransactionClient, excludeUserId: string) {
  const reviewers = await tx.user.findMany({
    where: {
      status: "ACTIVE",
      id: { not: excludeUserId },
      roles: {
        some: {
          role: { permissions: { some: { permission: { key: "information:review" } } } },
        },
      },
    },
    select: { id: true },
  });
  return reviewers.map((reviewer) => reviewer.id);
}

// Anyone who may view the module (read, submit, or review) can load its
// options. Submit-only roles still see their own submissions, never others'.
function requireInformationAccess(actor: InformationActor) {
  if (
    !actor.permissions.has("information:read") &&
    !actor.permissions.has("information:submit") &&
    !actor.permissions.has("information:review")
  ) {
    requireInformationPermission(actor, "information:read");
  }
}

export async function getOptions(actorId: string) {
  const actor = await getInformationActor(actorId);
  requireInformationAccess(actor);
  const allCampuses = actor.campusIds === null || actor.permissions.has("information:review");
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
    canReview: actor.permissions.has("information:review"),
    canSubmit: actor.permissions.has("information:submit"),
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
  const history = await prisma.informationHistory.findMany({
    where: { submissionId: id },
    include: { actor: { select: { id: true, fullName: true, username: true } } },
    orderBy: { createdAt: "asc" },
  });
  return { ...submission, history };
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

  return prisma.$transaction(async (tx) => {
    const submission = await tx.informationSubmission.create({
      data: { ...input, createdById: actorId },
      include: submissionInclude,
    });
    await tx.informationHistory.create({
      data: {
        submissionId: submission.id,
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
        entityId: submission.id,
      },
    });
    for (const reviewerId of await reviewerIds(tx, actorId)) {
      await enqueueNotification(tx, {
        dedupeKey: `information:${submission.id}:submitted:${reviewerId}`,
        recipientId: reviewerId,
        title: "New information submission",
        message: submission.title,
      });
    }
    return submission;
  });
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

  return prisma.$transaction(async (tx) => {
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
    for (const reviewerId of await reviewerIds(tx, actorId)) {
      await enqueueNotification(tx, {
        dedupeKey: `information:${id}:resubmitted:${Date.now()}:${reviewerId}`,
        recipientId: reviewerId,
        title: "Information resubmitted",
        message: existing.title,
      });
    }
    return tx.informationSubmission.findUniqueOrThrow({
      where: { id },
      include: submissionInclude,
    });
  });
}

export async function reviewSubmission(
  actorId: string,
  id: string,
  input: ReviewInformationInput,
) {
  const actor = await getInformationActor(actorId);
  requireInformationPermission(actor, "information:review");
  const existing = await findVisible(actor, id);

  return prisma.$transaction(async (tx) => {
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
}