/* eslint-disable @typescript-eslint/no-explicit-any -- report field values and filters are dynamic JSON payloads. */
import { prisma } from "../prisma";
import { randomUUID } from "node:crypto";
import { StudentModuleError } from "../students/student-errors";
import { getStudentActor, type StudentActor } from "../students/student-access";

export interface CreateReportInput {
  studentId: string;
  fullName: string;
  phoneNumber?: string;
  campusId?: string;
  department?: string;
  problemDescription: string;
  fieldValues?: Record<string, string>;
}

export interface CreateReportFieldInput {
  name: string;
  label: string;
  description?: string;
  type: "TEXT" | "LONG_TEXT" | "DROPDOWN" | "DATE" | "NUMBER" | "FILE_UPLOAD";
  isRequired?: boolean;
  isActive?: boolean;
  options?: string[];
}

export interface UpdateReportFieldInput {
  label?: string;
  description?: string;
  type?: "TEXT" | "LONG_TEXT" | "DROPDOWN" | "DATE" | "NUMBER" | "FILE_UPLOAD";
  isRequired?: boolean;
  isActive?: boolean;
  options?: string[];
}

export interface AssignExecutiveInput {
  reportId: string;
  executiveId: string;
}

export interface AddCommentInput {
  reportId: string;
  executiveId: string;
  text: string;
}

export type ReportStatus = "PENDING" | "IN_REVIEW" | "RESOLVED" | "REOPENED" | "ARCHIVED";

export async function createReport(input: CreateReportInput) {
  const referenceNumber = `REP-${randomUUID().slice(0, 8).toUpperCase()}`;

  const existing = await prisma.publicReport.findUnique({
    where: { referenceNumber },
  });
  if (existing) {
    return createReport(input);
  }

  const report = await prisma.$transaction(async (tx) => {
    const report = await tx.publicReport.create({
      data: {
        referenceNumber,
        studentId: input.studentId,
        fullName: input.fullName,
        phoneNumber: input.phoneNumber,
        campusId: input.campusId,
        department: input.department,
        problemDescription: input.problemDescription,
        status: "PENDING",
      },
    });

    if (input.fieldValues) {
      const fields = await tx.reportField.findMany({
        where: { isActive: true },
      });

      for (const field of fields) {
        const value = input.fieldValues[field.id];
        if (value !== undefined) {
          await tx.reportAnswer.create({
            data: {
              reportId: report.id,
              fieldId: field.id,
              studentId: input.studentId,
              value: String(value),
            },
          });
        }
      }
    }

    const executives = await tx.user.findMany({
      where: {
        roles: {
          some: {
            role: {
              name: {
                in: ["Peace Forum President", "Peace Forum Vice President", "Secretary"],
              },
            },
          },
        },
      },
      select: { id: true },
    });

    for (const exec of executives) {
      const dedupeKey = `report_submitted_${report.referenceNumber}_${exec.id}`;
      await tx.notificationOutbox.upsert({
        where: { dedupeKey },
        update: {},
        create: {
          dedupeKey,
          recipientId: exec.id,
          title: "New Report Submitted",
          message: `Report ${report.referenceNumber} has been submitted by ${input.fullName} (${input.studentId})`,
        },
      });
    }

    return report;
  });

  return report;
}

function assertReportCampusAccess(
  actor: StudentActor,
  campusId: string | null | undefined,
) {
  if (actor.campusIds === null) return;
  if (!campusId || !actor.campusIds.includes(campusId)) {
    throw new StudentModuleError(
      "You are not authorized to access that report.",
      403,
      "REPORT_ACCESS_DENIED",
    );
  }
}

export async function getReports(actorId: string, filters: {
  status?: string;
  campusId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  const actor = await getStudentActor(actorId);
  if (filters.campusId) assertReportCampusAccess(actor, filters.campusId);
  const { status, campusId, search, page, pageSize } = filters;

  const where: any = {};

  if (status) {
    where.status = status;
  }
  if (actor.campusIds !== null) {
    // Scoped readers only ever see reports from their authorized campuses.
    // Unscoped (campusId = null) reports are treated as university-wide.
    where.campusId = { in: actor.campusIds };
  } else if (campusId) {
    where.campusId = campusId;
  }
  if (search) {
    where.OR = [
      { fullName: { contains: search, mode: "insensitive" } },
      { referenceNumber: { contains: search, mode: "insensitive" } },
      { studentId: { contains: search, mode: "insensitive" } },
    ];
  }

  const pageNum = page || 1;
  const pageSizeNum = pageSize || 50;

  const [total, reports] = await prisma.$transaction([
    prisma.publicReport.count({ where }),
    prisma.publicReport.findMany({
      where,
      include: {
        answers: {
          include: { field: true },
        },
        attachments: true,
      } as any,
      orderBy: { createdAt: "desc" },
      skip: (pageNum - 1) * pageSizeNum,
      take: pageSizeNum,
    }) as any,
  ]);

  await prisma.auditLog.create({
    data: {
      actorId,
      action: "REPORTS_ACCESSED",
      entityType: "PublicReport",
      detail: { filters: { status, campusId, search, page: pageNum }, returned: total },
    },
  });

  return { total, reports };
}

export async function getReportById(reportId: string, viewerId: string) {
  const actor = await getStudentActor(viewerId);
  const report = await prisma.publicReport.findUnique({
    where: { id: reportId },
    include: {
      answers: {
        include: { field: true },
        orderBy: { createdAt: "asc" },
      },
      attachments: {
        orderBy: { createdAt: "desc" },
      },
    } as any,
  }) as any;

  if (!report) {
    throw new StudentModuleError("Report not found.", 404, "REPORT_NOT_FOUND");
  }
  assertReportCampusAccess(actor, report.campusId);
  await prisma.auditLog.create({
    data: {
      actorId: viewerId,
      campusId: report.campusId ?? null,
      action: "REPORT_VIEWED",
      entityType: "PublicReport",
      entityId: report.id,
    },
  });

  return report;
}

export async function updateReportStatus(
  reportId: string,
  status: string,
  actorId: string,
) {
  const actor = await getStudentActor(actorId);
  const existing = await prisma.publicReport.findUnique({
    where: { id: reportId },
    select: { id: true, campusId: true, status: true },
  });
  if (!existing) {
    throw new StudentModuleError("Report not found.", 404, "REPORT_NOT_FOUND");
  }
  assertReportCampusAccess(actor, existing.campusId);
  const report = await prisma.$transaction(async (tx) => {
    const updated = (await tx.publicReport.update({
      where: { id: reportId },
      data: { status: status as any },
    })) as any;
    await tx.auditLog.create({
      data: {
        actorId,
        campusId: existing.campusId ?? null,
        action: "REPORT_STATUS_CHANGED",
        entityType: "PublicReport",
        entityId: reportId,
        detail: { previousStatus: existing.status, newStatus: status },
      },
    });
    return updated;
  });

  return report;
}

export async function addComment(
  reportId: string,
  executiveId: string,
  text: string,
) {
  const actor = await getStudentActor(executiveId);
  const existing = await prisma.publicReport.findUnique({
    where: { id: reportId },
    select: { id: true, campusId: true },
  });
  if (!existing) {
    throw new StudentModuleError("Report not found.", 404, "REPORT_NOT_FOUND");
  }
  assertReportCampusAccess(actor, existing.campusId);

  await prisma.notification.create({
    data: {
      recipientId: executiveId,
      title: "Report Comment",
      message: `Comment on report ${reportId}: ${text}`,
    },
  });

  return true;
}

export async function assignExecutive(
  reportId: string,
  executiveId: string,
  actorId: string,
) {
  const actor = await getStudentActor(actorId);
  const existing = await prisma.publicReport.findUnique({
    where: { id: reportId },
    select: { id: true, campusId: true },
  });
  if (!existing) {
    throw new StudentModuleError("Report not found.", 404, "REPORT_NOT_FOUND");
  }
  assertReportCampusAccess(actor, existing.campusId);

  const report = await prisma.publicReport.update({
    where: { id: reportId } as any,
    data: {} as any,
  }) as any;

  await prisma.notification.create({
    data: {
      recipientId: executiveId,
      title: "Report Assigned",
      message: "Report has been assigned for review",
    },
  });

  await prisma.auditLog.create({
    data: {
      actorId,
      campusId: existing.campusId ?? null,
      action: "REPORT_ASSIGNED",
      entityType: "PublicReport",
      entityId: reportId,
      detail: { assignedTo: executiveId },
    },
  });

  return report;
}

export async function createReportField(input: CreateReportFieldInput) {
  const field = await prisma.reportField.create({
    data: {
      name: input.name,
      label: input.label,
      description: input.description,
      type: input.type,
      isRequired: input.isRequired ?? true,
      isActive: input.isActive ?? true,
      options: input.options ?? [],
    } as any,
  }) as any;

  return field;
}

export async function getReportFields(filters: { isActive?: boolean }) {
  const { isActive } = filters;
  const where = isActive !== undefined ? { isActive } : {};

  return prisma.reportField.findMany({
    where,
    orderBy: { orderNumber: "asc", createdAt: "asc" },
  });
}

export async function updateReportField(
  fieldId: string,
  input: UpdateReportFieldInput,
) {
  const field = await prisma.reportField.update({
    where: { id: fieldId },
    data: {
      ...(input.label !== undefined && { label: input.label }),
      ...(input.description !== undefined && { description: input.description }),
      ...(input.type !== undefined && { type: input.type }),
      ...(input.isRequired !== undefined && { isRequired: input.isRequired }),
      ...(input.isActive !== undefined && { isActive: input.isActive }),
      ...(input.options !== undefined && { options: input.options }),
    },
  });

  return field;
}

export async function deleteReportField(fieldId: string) {
  return prisma.reportField.update({
    where: { id: fieldId },
    data: { isActive: false },
  });
}

export async function getActiveReportFields() {
  return prisma.reportField.findMany({
    where: { isActive: true },
    orderBy: { orderNumber: "asc", createdAt: "asc" },
  });
}

export async function saveReportAnswers(
  reportId: string,
  actorId: string,
  answers: Array<{ fieldId: string; value: string }>,
) {
  const actor = await getStudentActor(actorId);
  const existing = await prisma.publicReport.findUnique({
    where: { id: reportId },
    select: { id: true, campusId: true },
  });
  if (!existing) {
    throw new StudentModuleError("Report not found.", 404, "REPORT_NOT_FOUND");
  }
  assertReportCampusAccess(actor, existing.campusId);

  await prisma.reportAnswer.deleteMany({
    where: { reportId, studentId: actorId },
  });

  for (const answer of answers) {
    await prisma.reportAnswer.create({
      data: {
        reportId,
        fieldId: answer.fieldId,
        studentId: actorId,
        value: answer.value,
      },
    });
  }

  return { saved: answers.length };
}

export async function getReportAnswers(
  reportId: string,
  fieldIds?: string | string[] | undefined,
  actorId?: string,
) {
  if (actorId) {
    const actor = await getStudentActor(actorId);
    const existing = await prisma.publicReport.findUnique({
      where: { id: reportId },
      select: { id: true, campusId: true },
    });
    if (!existing) {
      throw new StudentModuleError("Report not found.", 404, "REPORT_NOT_FOUND");
    }
    assertReportCampusAccess(actor, existing.campusId);
  }
  const where: any = { reportId };
  if (fieldIds && fieldIds.length > 0) {
    where.fieldId = { in: fieldIds };
  }

  return prisma.reportAnswer.findMany({
    where,
    include: { field: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function getReportAttachments(reportId: string, actorId?: string) {
  if (actorId) {
    const actor = await getStudentActor(actorId);
    const existing = await prisma.publicReport.findUnique({
      where: { id: reportId },
      select: { id: true, campusId: true },
    });
    if (!existing) {
      throw new StudentModuleError("Report not found.", 404, "REPORT_NOT_FOUND");
    }
    assertReportCampusAccess(actor, existing.campusId);
  }
  return prisma.reportAttachment.findMany({
    where: { reportId },
    orderBy: { createdAt: "desc" },
  });
}