import { randomBytes } from "node:crypto";
import { DisciplinaryCaseStatus, type Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import {
  canCaseActorAccessCampus,
  getCaseActor,
  requireCasePermission,
  type CaseActor,
} from "./case-access";
import { campusScopeFilter } from "../students/student-access";
import {
  enqueueNotification,
  processNotificationOutbox,
} from "../notifications/notification-repository";
import { CaseModuleError } from "./case-errors";
import type {
  CaseQuery,
  CreateCaseInput,
  EvidenceFileInput,
  ForwardCaseInput,
  UpdateCaseInput,
} from "./case-validation";

const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;

export const caseResolverRoleNames = [
  "Peace Forum President",
  "Peace Forum Vice President",
  "Secretary",
  "President's Office Staff",
  "President's Office Chairman",
  "President's Representative",
  "Peace Values Education",
  "Women Affairs",
  "Media and Communication",
  "Rapid Response and Early Warning",
  "Command Post",
  "Campus Police",
] as const;

const activeStatuses: DisciplinaryCaseStatus[] = [
  DisciplinaryCaseStatus.REGISTERED,
  DisciplinaryCaseStatus.UNDER_REVIEW,
  DisciplinaryCaseStatus.INVESTIGATION_IN_PROGRESS,
  DisciplinaryCaseStatus.PENDING_ACTION,
  DisciplinaryCaseStatus.REFERRED,
  DisciplinaryCaseStatus.REOPENED,
];

const caseListInclude = {
  student: {
    select: {
      id: true,
      studentId: true,
      fullName: true,
      phoneNumber: true,
      department: true,
      block: true,
      dormitory: true,
      room: true,
    },
  },
  campus: { select: { id: true, name: true, code: true } },
  createdBy: { select: { id: true, fullName: true } },
  updatedBy: { select: { id: true, fullName: true } },
  forwardedToPresidentBy: { select: { id: true, fullName: true } },
} satisfies Prisma.DisciplinaryCaseInclude;

const caseDetailInclude = {
  ...caseListInclude,
  evidence: {
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      size: true,
      createdAt: true,
      uploadedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { createdAt: "desc" as const },
  },
  investigators: {
    include: {
      user: { select: { id: true, fullName: true, username: true } },
      assignedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { assignedAt: "desc" as const },
  },
  resolvers: {
    include: {
      user: { select: { id: true, fullName: true, username: true } },
      assignedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { assignedAt: "asc" as const },
  },
  history: {
    include: { actor: { select: { id: true, fullName: true } } },
    orderBy: { createdAt: "desc" as const },
  },
} satisfies Prisma.DisciplinaryCaseInclude;

type CaseRecord = Prisma.DisciplinaryCaseGetPayload<{ include: typeof caseListInclude }>;
type CaseDetailRecord = Prisma.DisciplinaryCaseGetPayload<{ include: typeof caseDetailInclude }>;

function optional(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function normalizeId(value: string) {
  return value.trim().toUpperCase();
}

function comparable(value: unknown): Prisma.InputJsonValue | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  return null;
}

function campusWhere(actor: CaseActor): Prisma.DisciplinaryCaseWhereInput {
  const scope = actor.campusIds === null ? {} : { campusId: { in: actor.campusIds } };
  if (actor.roles.has("University President") && !actor.permissions.has("case:manage")) {
    return {
      ...scope,
      forwardedToPresidentAt: { not: null },
    };
  }
  return scope;
}

function serializeCase(record: CaseRecord) {
  return {
    id: record.id,
    caseNumber: record.caseNumber,
    status: record.status,
    caseType: record.caseType,
    description: record.summary,
    notes: record.notes,
    location: record.location,
    incidentDate: record.incidentDate.toISOString(),
    reportedBy: record.reportedBy,
    reportedByPhone: record.reportedByPhone,
    findings: record.findings,
    decision: record.decision,
    reopenReason: record.reopenReason,
    assignedAt: record.assignedAt?.toISOString() ?? null,
    resolvedAt: record.resolvedAt?.toISOString() ?? null,
    forwardedToPresidentAt: record.forwardedToPresidentAt?.toISOString() ?? null,
    forwardedToPresidentBy: record.forwardedToPresidentBy ?? null,
    forwardReason: record.forwardReason ?? null,
    student: record.student,
    campus: record.campus,
    createdBy: record.createdBy,
    updatedBy: record.updatedBy,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function serializeCaseDetail(record: CaseDetailRecord) {
  return {
    ...serializeCase(record),
    evidence: record.evidence.map((item) => ({
      id: item.id,
      fileName: item.fileName,
      mimeType: item.mimeType,
      size: item.size,
      createdAt: item.createdAt.toISOString(),
      uploadedBy: item.uploadedBy,
    })),
    investigators: record.investigators.map((item) => ({
      userId: item.userId,
      assignedAt: item.assignedAt.toISOString(),
      user: item.user,
      assignedBy: item.assignedBy,
    })),
    resolvers: record.resolvers.map((item) => ({
      userId: item.userId,
      assignedAt: item.assignedAt.toISOString(),
      user: item.user,
      assignedBy: item.assignedBy,
    })),
    history: record.history.map((item) => ({
      id: item.id,
      action: item.action,
      detail: item.detail,
      actor: item.actor?.fullName ?? "System",
      createdAt: item.createdAt.toISOString(),
    })),
  };
}

function decodeEvidence(file: EvidenceFileInput) {
  const content = file.contentBase64.replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) {
    throw new CaseModuleError(
      `Evidence file "${file.fileName}" is not valid base64.`,
      400,
      "INVALID_EVIDENCE",
    );
  }
  const data = Buffer.from(content, "base64");
  if (data.length === 0 || data.length > MAX_EVIDENCE_BYTES) {
    throw new CaseModuleError(
      `Evidence file "${file.fileName}" must be between 1 byte and 5 MB.`,
      400,
      "INVALID_EVIDENCE",
    );
  }
  return {
    fileName: file.fileName.trim(),
    mimeType: file.mimeType,
    size: data.length,
    data,
  };
}

async function generateCaseNumber() {
  const year = new Date().getFullYear();
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const caseNumber = `CASE-${year}-${randomBytes(4).toString("hex").toUpperCase()}`;
    const existing = await prisma.disciplinaryCase.findUnique({
      where: { caseNumber },
      select: { id: true },
    });
    if (!existing) return caseNumber;
  }
  throw new CaseModuleError(
    "A unique case number could not be generated. Try again.",
    500,
    "CASE_NUMBER_GENERATION_FAILED",
  );
}

type HistoryInput = {
  caseId: string;
  campusId: string;
  caseNumber: string;
  actorId: string;
  action: string;
  detail?: Prisma.InputJsonValue;
};

async function recordHistory(tx: Prisma.TransactionClient, input: HistoryInput) {
  await tx.caseHistory.create({
    data: {
      caseId: input.caseId,
      actorId: input.actorId,
      action: input.action,
      detail: input.detail,
    },
  });
  await tx.auditLog.create({
    data: {
      actorId: input.actorId,
      campusId: input.campusId,
      action: `DISCIPLINARY_CASE_${input.action}`,
      entityType: "DisciplinaryCase",
      entityId: input.caseId,
      detail: input.detail,
    },
  });
}

async function findCaseStudent(actor: CaseActor, reference: string) {
  const value = reference.trim();
  const normalized = normalizeId(value);
  const matches = await prisma.student.findMany({
    where: {
      AND: [
        campusScopeFilter(actor),
        {
          OR: [
            { id: value },
            { studentId: { equals: normalized, mode: "insensitive" } },
            { fullName: { equals: value, mode: "insensitive" } },
          ],
        },
      ],
    },
    select: {
      id: true,
      studentId: true,
      fullName: true,
      phoneNumber: true,
      campusId: true,
      department: true,
      block: true,
      dormitory: true,
      room: true,
    },
    take: 5,
  });
  if (matches.length === 0) {
    throw new CaseModuleError("No student matches that ID or name.", 404, "STUDENT_NOT_FOUND");
  }
  if (matches.length > 1) {
    throw new CaseModuleError(
      "More than one student matches that name. Select the student by ID.",
      409,
      "AMBIGUOUS_STUDENT",
    );
  }
  return matches[0]!;
}

type ResolverCandidate = {
  id: string;
  fullName: string;
  username: string;
  roles: string[];
  campusIds: string[] | null;
  hasPhoto: boolean;
};

async function listResolverCandidates(actor: CaseActor): Promise<ResolverCandidate[]> {
  const users = await prisma.user.findMany({
    where: {
      status: "ACTIVE",
      roles: {
        some: { role: { name: { in: [...caseResolverRoleNames] } } },
      },
    },
    select: {
      id: true,
      fullName: true,
      username: true,
      profilePhotoUpdatedAt: true,
      campuses: { select: { campusId: true } },
      roles: {
        select: {
          role: {
            select: {
              name: true,
              isGlobal: true,
              permissions: { select: { permission: { select: { key: true } } } },
            },
          },
        },
      },
    },
    orderBy: [{ fullName: "asc" }, { id: "asc" }],
  });

  return users
    .filter((user) => {
      const permissions = new Set(
        user.roles.flatMap(({ role }) =>
          role.permissions.map(({ permission }) => permission.key),
        ),
      );
      if (!permissions.has("case:read") && !permissions.has("case:manage")) return false;
      const isGlobal = user.roles.some(({ role }) => role.isGlobal);
      const campusIds = isGlobal ? null : user.campuses.map(({ campusId }) => campusId);
      if (actor.campusIds === null) return true;
      if (campusIds === null) return true;
      return campusIds.some((campusId) => actor.campusIds!.includes(campusId));
    })
    .map((user) => {
      const isGlobal = user.roles.some(({ role }) => role.isGlobal);
      return {
        id: user.id,
        fullName: user.fullName,
        username: user.username,
        roles: user.roles.map(({ role }) => role.name),
        campusIds: isGlobal ? null : user.campuses.map(({ campusId }) => campusId),
        hasPhoto: Boolean(user.profilePhotoUpdatedAt),
      };
    });
}

export async function listCaseOptions(actorId: string) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:manage");
  const [campuses, resolvers] = await Promise.all([
    prisma.campus.findMany({
      where: {
        isActive: true,
        ...(actor.campusIds === null ? {} : { id: { in: actor.campusIds } }),
      },
      select: { id: true, name: true, code: true },
      orderBy: { name: "asc" },
    }),
    listResolverCandidates(actor),
  ]);
  return { campuses, resolvers };
}

async function validateResolvers(actor: CaseActor, userIds: string[], campusId: string) {
  const uniqueIds = [...new Set(userIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return uniqueIds;
  const candidates = await listResolverCandidates(actor);
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  for (const userId of uniqueIds) {
    const candidate = byId.get(userId);
    if (!candidate) {
      throw new CaseModuleError(
        "One or more selected case resolvers are not eligible to handle cases.",
        400,
        "INVALID_RESOLVER",
      );
    }
    if (candidate.campusIds !== null && !candidate.campusIds.includes(campusId)) {
      throw new CaseModuleError(
        "Selected case resolvers must be authorized for this campus.",
        403,
        "INVALID_RESOLVER",
      );
    }
  }
  return uniqueIds;
}

async function validateInvestigators(actor: CaseActor, userIds: string[], campusId: string) {
  const uniqueIds = [...new Set(userIds.map((id) => id.trim()))];
  if (uniqueIds.length === 0) return uniqueIds;

  const users = await prisma.user.findMany({
    where: { id: { in: uniqueIds }, status: "ACTIVE" },
    select: { id: true },
  });
  if (users.length !== uniqueIds.length) {
    throw new CaseModuleError(
      "One or more selected investigators are not active accounts.",
      400,
      "INVALID_INVESTIGATOR",
    );
  }

  for (const userId of uniqueIds) {
    const investigator = await getCaseActor(userId);
    const canHandleCases =
      investigator.permissions.has("case:read") || investigator.permissions.has("case:manage");
    if (!canHandleCases || !canCaseActorAccessCampus(investigator, campusId)) {
      throw new CaseModuleError(
        "Selected investigators must be authorized for this campus.",
        403,
        "INVALID_INVESTIGATOR",
      );
    }
  }
  return uniqueIds;
}

async function findAccessibleCase(
  actorId: string,
  caseId: string,
  permission: "case:read" | "case:manage",
) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, permission);
  const record = await prisma.disciplinaryCase.findFirst({
    where: { id: caseId, ...campusWhere(actor) },
    include: caseDetailInclude,
  });
  if (!record) {
    throw new CaseModuleError("Disciplinary case not found.", 404, "CASE_NOT_FOUND");
  }
  return { actor, record };
}

// Investigator candidates use the same eligibility rules as case resolvers
// (case:read/case:manage + campus scope) instead of the account-management API,
// which is restricted to account managers.
export async function lookupInvestigators(actorId: string, query: string) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:manage");
  const value = query.trim().toLowerCase();
  const candidates = await listResolverCandidates(actor);
  return candidates
    .filter(
      (candidate) =>
        !value ||
        candidate.fullName.toLowerCase().includes(value) ||
        candidate.username.toLowerCase().includes(value),
    )
    .slice(0, 10)
    .map(({ id, fullName, username }) => ({ id, fullName, username }));
}

export async function lookupStudents(actorId: string, query: string) {  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:manage");
  const value = query.trim();
  const students = await prisma.student.findMany({
    where: {
      AND: [
        campusScopeFilter(actor),
        {
          OR: [
            { studentId: { contains: value, mode: "insensitive" } },
            { fullName: { contains: value, mode: "insensitive" } },
            { phoneNumber: { contains: value, mode: "insensitive" } },
          ],
        },
      ],
    },
    select: {
      id: true,
      studentId: true,
      fullName: true,
      phoneNumber: true,
      block: true,
      dormitory: true,
      room: true,
      campus: { select: { id: true, name: true, code: true } },
    },
    orderBy: { fullName: "asc" },
    take: 10,
  });
  return students;
}

export async function listCases(actorId: string, query: CaseQuery) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:read");

  const conditions: Prisma.DisciplinaryCaseWhereInput[] = [campusWhere(actor)];
  const search = optional(query.search);
  if (search) {
    conditions.push({
      OR: [
        { student: { fullName: { contains: search, mode: "insensitive" } } },
        { student: { studentId: { contains: search, mode: "insensitive" } } },
        { student: { phoneNumber: { contains: search, mode: "insensitive" } } },
        { caseNumber: { contains: search, mode: "insensitive" } },
        { student: { block: { contains: search, mode: "insensitive" } } },
        { student: { dormitory: { contains: search, mode: "insensitive" } } },
        { student: { room: { contains: search, mode: "insensitive" } } },
      ],
    });
  }
  if (optional(query.campusId)) conditions.push({ campusId: query.campusId });
  if (optional(query.department)) {
    conditions.push({ student: { department: { equals: query.department, mode: "insensitive" } } });
  }
  if (query.status === "ACTIVE") {
    conditions.push({ status: { in: activeStatuses } });
  } else if (query.status) {
    conditions.push({ status: query.status as DisciplinaryCaseStatus });
  }
  if (optional(query.caseType)) {
    conditions.push({ caseType: { equals: query.caseType, mode: "insensitive" } });
  }
  if (query.incidentFrom || query.incidentTo) {
    conditions.push({
      incidentDate: {
        ...(query.incidentFrom ? { gte: query.incidentFrom } : {}),
        ...(query.incidentTo ? { lte: query.incidentTo } : {}),
      },
    });
  }

  const where: Prisma.DisciplinaryCaseWhereInput = { AND: conditions };
  const orderBy: Prisma.DisciplinaryCaseOrderByWithRelationInput = (() => {
    switch (query.sort) {
      case "caseNumber":
        return { caseNumber: query.direction };
      case "fullName":
        return { student: { fullName: query.direction } };
      case "studentId":
        return { student: { studentId: query.direction } };
      case "status":
        return { status: query.direction };
      case "createdAt":
        return { createdAt: query.direction };
      default:
        return { incidentDate: query.direction };
    }
  })();

  const [total, records] = await Promise.all([
    prisma.disciplinaryCase.count({ where }),
    prisma.disciplinaryCase.findMany({
      where,
      include: caseListInclude,
      orderBy,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  return {
    cases: records.map(serializeCase),
    total,
    page: query.page,
    pageSize: query.pageSize,
    pageCount: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

export async function getCase(actorId: string, caseId: string) {
  const { actor, record } = await findAccessibleCase(actorId, caseId, "case:read");
  await prisma.$transaction([
    prisma.caseHistory.create({
      data: {
        caseId: record.id,
        actorId: actor.id,
        action: "CASE_VIEWED",
      },
    }),
    prisma.auditLog.create({
      data: {
        actorId: actor.id,
        campusId: record.campusId,
        action: "DISCIPLINARY_CASE_CASE_VIEWED",
        entityType: "DisciplinaryCase",
        entityId: record.id,
        detail: { caseNumber: record.caseNumber },
      },
    }),
  ]);
  const updated = await prisma.disciplinaryCase.findUniqueOrThrow({
    where: { id: record.id },
    include: caseDetailInclude,
  });
  const serialized = serializeCaseDetail(updated);
  // Expose both a flat case object (legacy frontend shape) and a `case` key.
  return { ...serialized, case: serialized };
}

export async function createCase(actorId: string, input: CreateCaseInput) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:manage");
  const student = await findCaseStudent(actor, input.studentId);
  if (!canCaseActorAccessCampus(actor, student.campusId)) {
    throw new CaseModuleError(
      "You cannot register a case outside your authorized campuses.",
      403,
      "CAMPUS_ACCESS_DENIED",
    );
  }
  if (input.campusId && input.campusId !== student.campusId) {
    throw new CaseModuleError(
      "The selected campus does not match the student's campus.",
      400,
      "CAMPUS_MISMATCH",
    );
  }
  const resolverIds = await validateResolvers(actor, input.resolverIds, student.campusId);
  const evidence = input.evidence.map(decodeEvidence);
  const caseNumber = await generateCaseNumber();
  const resolverNames = resolverIds.length
    ? (
        await prisma.user.findMany({
          where: { id: { in: resolverIds } },
          select: { fullName: true },
          orderBy: { fullName: "asc" },
        })
      ).map(({ fullName }) => fullName)
    : [];
  const detail = {
    caseNumber,
    studentId: student.studentId,
    studentName: student.fullName,
    caseType: input.caseType.trim(),
    incidentDate: input.incidentDate.toISOString(),
  };

  return prisma.$transaction(async (tx) => {
    const created = await tx.disciplinaryCase.create({
      data: {
        caseNumber,
        studentId: student.id,
        campusId: student.campusId,
        status: DisciplinaryCaseStatus.REGISTERED,
        caseType: input.caseType.trim(),
        summary: input.description.trim(),
        notes: optional(input.notes),
        location: input.location.trim(),
        incidentDate: input.incidentDate,
        reportedBy:
          optional(input.reportedBy) ?? resolverNames[0] ?? "Case Resolver",
        reportedByPhone: optional(input.reportedByPhone),
        createdById: actor.id,
        updatedById: actor.id,
      },
      select: { id: true },
    });

    for (const userId of resolverIds) {
      await tx.caseResolver.create({
        data: { caseId: created.id, userId, assignedById: actor.id },
      });
    }

    await recordHistory(tx, {
      caseId: created.id,
      campusId: student.campusId,
      caseNumber,
      actorId: actor.id,
      action: "CASE_REGISTERED",
      detail: resolverIds.length ? { ...detail, resolverIds } : detail,
    });

    for (const file of evidence) {
      const attachment = await tx.caseEvidence.create({
        data: {
          caseId: created.id,
          fileName: file.fileName,
          mimeType: file.mimeType,
          size: file.size,
          data: file.data,
          uploadedById: actor.id,
        },
        select: { id: true },
      });
      await recordHistory(tx, {
        caseId: created.id,
        campusId: student.campusId,
        caseNumber,
        actorId: actor.id,
        action: "EVIDENCE_ADDED",
        detail: { evidenceId: attachment.id, fileName: file.fileName },
      });
    }

    const record = await tx.disciplinaryCase.findUniqueOrThrow({
      where: { id: created.id },
      include: caseDetailInclude,
    });
    return serializeCaseDetail(record);
  });
}

export async function updateCase(actorId: string, caseId: string, input: UpdateCaseInput) {
  const { actor, record } = await findAccessibleCase(actorId, caseId, "case:manage");

  const effectiveKeys = [
    "caseType",
    "description",
    "incidentDate",
    "location",
    "notes",
    "reportedBy",
    "reportedByPhone",
    "status",
    "findings",
    "decision",
    "investigatorIds",
    "resolverIds",
    "evidence",
  ] as const;
  if (!effectiveKeys.some((key) => input[key] !== undefined)) {
    throw new CaseModuleError("Provide at least one field to update.", 400, "NO_CASE_CHANGES");
  }

  const investigatorIds = input.investigatorIds
    ? await validateInvestigators(actor, input.investigatorIds, record.campusId)
    : undefined;
  const resolverIds = input.resolverIds
    ? await validateResolvers(actor, input.resolverIds, record.campusId)
    : undefined;
  const evidence = input.evidence?.map(decodeEvidence) ?? [];

  const changes: Record<string, unknown> = {
    updatedById: actor.id,
  };
  const before: Record<string, Prisma.InputJsonValue | null> = {};
  const after: Record<string, Prisma.InputJsonValue | null> = {};

  function change(key: string, value: unknown, beforeValue: unknown) {
    changes[key] = value;
    before[key] = comparable(beforeValue);
    after[key] = comparable(value);
  }

  if (input.caseType !== undefined) change("caseType", input.caseType.trim(), record.caseType);
  if (input.description !== undefined) change("summary", input.description.trim(), record.summary);
  if (input.incidentDate !== undefined) {
    change("incidentDate", input.incidentDate, record.incidentDate);
  }
  if (input.location !== undefined) change("location", input.location.trim(), record.location);
  if (input.notes !== undefined) change("notes", optional(input.notes), record.notes);
  if (input.reportedBy !== undefined) {
    change("reportedBy", optional(input.reportedBy) ?? "Case Resolver", record.reportedBy);
  }
  if (input.reportedByPhone !== undefined) {
    change("reportedByPhone", optional(input.reportedByPhone), record.reportedByPhone);
  }
  if (input.findings !== undefined) change("findings", optional(input.findings), record.findings);
  if (input.decision !== undefined) change("decision", optional(input.decision), record.decision);

  let statusChanged = false;
  let reopened = false;
  if (input.status && input.status !== record.status) {
    if (input.status === "REOPENED") {
      if (record.status !== DisciplinaryCaseStatus.RESOLVED || !optional(input.statusReason)) {
        throw new CaseModuleError(
          "Only a resolved case can be reopened, and a reason is required.",
          400,
          "INVALID_REOPEN",
        );
      }
      changes.reopenReason = optional(input.statusReason);
      changes.resolvedAt = null;
      reopened = true;
    }
    if (input.status === "RESOLVED") changes.resolvedAt = new Date();
    change("status", input.status as DisciplinaryCaseStatus, record.status);
    statusChanged = true;
  }

  let assignedAt = record.assignedAt;

  const statusDetail: Prisma.InputJsonValue = {
    caseNumber: record.caseNumber,
    fromStatus: record.status,
    toStatus: (input.status ?? record.status) as string,
    ...(optional(input.statusReason) ? { reason: optional(input.statusReason) } : {}),
  };

  return prisma.$transaction(async (tx) => {
    await tx.disciplinaryCase.update({
      where: { id: record.id },
      data: changes as Prisma.DisciplinaryCaseUncheckedUpdateInput,
    });

    if (statusChanged) {
      await recordHistory(tx, {
        caseId: record.id,
        campusId: record.campusId,
        caseNumber: record.caseNumber,
        actorId: actor.id,
        action: "CASE_STATUS_CHANGED",
        detail: statusDetail,
      });
      if (reopened) {
        await recordHistory(tx, {
          caseId: record.id,
          campusId: record.campusId,
          caseNumber: record.caseNumber,
          actorId: actor.id,
          action: "CASE_REOPENED",
          detail: {
            caseNumber: record.caseNumber,
            fromStatus: record.status,
            reason: optional(input.statusReason),
            reopenReason: optional(input.statusReason),
          },
        });
      }
    }
    if (input.findings !== undefined) {
      await recordHistory(tx, {
        caseId: record.id,
        campusId: record.campusId,
        caseNumber: record.caseNumber,
        actorId: actor.id,
        action: "FINDINGS_RECORDED",
        detail: { findings: optional(input.findings) },
      });
    }
    if (input.decision !== undefined) {
      await recordHistory(tx, {
        caseId: record.id,
        campusId: record.campusId,
        caseNumber: record.caseNumber,
        actorId: actor.id,
        action: "DECISION_RECORDED",
        detail: { decision: optional(input.decision) },
      });
    }
    if (investigatorIds) {
      await tx.caseInvestigator.deleteMany({ where: { caseId: record.id } });
      for (const userId of investigatorIds) {
        await tx.caseInvestigator.create({
          data: {
            caseId: record.id,
            userId,
            assignedById: actor.id,
          },
        });
      }
      await recordHistory(tx, {
        caseId: record.id,
        campusId: record.campusId,
        caseNumber: record.caseNumber,
        actorId: actor.id,
        action: "INVESTIGATORS_ASSIGNED",
        detail: { investigatorIds },
      });
      assignedAt = new Date();
      await tx.disciplinaryCase.update({
        where: { id: record.id },
        data: { assignedAt },
      });
    }
    if (resolverIds) {
      await tx.caseResolver.deleteMany({ where: { caseId: record.id } });
      for (const userId of resolverIds) {
        await tx.caseResolver.create({
          data: {
            caseId: record.id,
            userId,
            assignedById: actor.id,
          },
        });
      }
      await recordHistory(tx, {
        caseId: record.id,
        campusId: record.campusId,
        caseNumber: record.caseNumber,
        actorId: actor.id,
        action: "CASE_RESOLVERS_ASSIGNED",
        detail: { resolverIds },
      });
    }
    if (Object.keys(before).length > 0) {
      await recordHistory(tx, {
        caseId: record.id,
        campusId: record.campusId,
        caseNumber: record.caseNumber,
        actorId: actor.id,
        action: "CASE_UPDATED",
        detail: {
          caseNumber: record.caseNumber,
          changes: { before, after },
          ...(optional(input.statusReason) ? { reason: optional(input.statusReason) } : {}),
        },
      });
    }
    for (const file of evidence) {
      const attachment = await tx.caseEvidence.create({
        data: {
          caseId: record.id,
          fileName: file.fileName,
          mimeType: file.mimeType,
          size: file.size,
          data: file.data,
          uploadedById: actor.id,
        },
        select: { id: true },
      });
      await recordHistory(tx, {
        caseId: record.id,
        campusId: record.campusId,
        caseNumber: record.caseNumber,
        actorId: actor.id,
        action: "EVIDENCE_ADDED",
        detail: { evidenceId: attachment.id, fileName: file.fileName },
      });
    }

    const updated = await tx.disciplinaryCase.findUniqueOrThrow({
      where: { id: record.id },
      include: caseDetailInclude,
    });
    return serializeCaseDetail(updated);
  });
}

export async function getCaseEvidence(actorId: string, caseId: string, evidenceId: string) {
  const { actor, record } = await findAccessibleCase(actorId, caseId, "case:read");
  const evidence = await prisma.caseEvidence.findFirst({
    where: { id: evidenceId, caseId: record.id },
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      size: true,
      data: true,
    },
  });
  if (!evidence) {
    throw new CaseModuleError("Evidence file not found.", 404, "EVIDENCE_NOT_FOUND");
  }
  // Record who accessed protected evidence (case history + audit trail).
  await prisma.$transaction([
    prisma.caseHistory.create({
      data: {
        caseId: record.id,
        actorId: actor.id,
        action: "EVIDENCE_VIEWED",
        detail: { evidenceId: evidence.id, fileName: evidence.fileName },
      },
    }),
    prisma.auditLog.create({
      data: {
        actorId: actor.id,
        campusId: record.campusId,
        action: "DISCIPLINARY_CASE_EVIDENCE_VIEWED",
        entityType: "DisciplinaryCase",
        entityId: record.id,
        detail: { evidenceId: evidence.id, fileName: evidence.fileName },
      },
    }),
  ]);
  return evidence;
}

export async function forwardCaseToPresident(
  actorId: string,
  caseId: string,
  input: ForwardCaseInput,
) {
  const { actor, record } = await findAccessibleCase(actorId, caseId, "case:manage");
  const cleanReason = input.reason.trim();
  const forwardedAt = new Date();

  const updated = await prisma.$transaction(async (tx) => {
    await tx.disciplinaryCase.update({
      where: { id: record.id },
      data: {
        forwardedToPresidentAt: forwardedAt,
        forwardedToPresidentById: actor.id,
        forwardReason: cleanReason,
        updatedById: actor.id,
      },
    });
    await recordHistory(tx, {
      caseId: record.id,
      campusId: record.campusId,
      caseNumber: record.caseNumber,
      actorId: actor.id,
      action: "FORWARDED_TO_PRESIDENT",
      detail: {
        caseNumber: record.caseNumber,
        reason: cleanReason,
      },
    });
    const universityPresident = await tx.user.findFirst({
      where: {
        status: "ACTIVE",
        roles: { some: { role: { name: "University President" } } },
      },
      select: { id: true },
    });
    if (universityPresident) {
      await enqueueNotification(tx, {
        dedupeKey: `case:${record.id}:forwarded-up:${forwardedAt.getTime()}`,
        recipientId: universityPresident.id,
        title: "Disciplinary case forwarded to University President",
        message: `Case ${record.caseNumber} (${record.student.fullName}) was forwarded: ${cleanReason}`,
      });
    }
    const detailRecord = await tx.disciplinaryCase.findUniqueOrThrow({
      where: { id: record.id },
      include: caseDetailInclude,
    });
    return serializeCaseDetail(detailRecord);
  });
  await processNotificationOutbox();
  return updated;
}
