import { randomBytes } from "node:crypto";
import { DisciplinaryCaseStatus, type Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import {
  enqueueNotification,
  processNotificationOutbox,
} from "../notifications/notification-repository";
import {
  canCaseActorAccessCampus,
  caseReadCampusFilter,
  getCaseActor,
  requireCasePermission,
  type CaseActor,
} from "./case-access";
import { campusScopeFilter } from "../students/student-access";
import { CaseModuleError } from "./case-errors";
import type {
  CaseQuery,
  CreateCaseInput,
  EvidenceFileInput,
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
      sex: true,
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
  forwards: {
    select: {
      id: true,
      note: true,
      readAt: true,
      createdAt: true,
      recipient: { select: { id: true, fullName: true, username: true } },
      forwardedBy: { select: { id: true, fullName: true } },
    },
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

/** Read visibility is PF-wide; management keeps campus scope. University President only sees forwarded cases. */
function readCampusWhere(actor: CaseActor): Prisma.DisciplinaryCaseWhereInput {
  const filter = caseReadCampusFilter(actor);
  const scope: Prisma.DisciplinaryCaseWhereInput =
    "campusId" in filter ? (filter as Prisma.DisciplinaryCaseWhereInput) : {};
  if (actor.roles.has("University President") && !actor.permissions.has("case:manage")) {
    return {
      ...scope,
      forwardedToPresidentAt: { not: null },
    };
  }
  return scope;
}

function serializeCaseStudent(record: CaseRecord) {
  if (record.student) {
    return {
      id: record.student.id,
      studentId: record.student.studentId,
      fullName: record.student.fullName,
      phoneNumber: record.student.phoneNumber ?? record.studentPhone,
      department: record.student.department,
      sex: record.student.sex ?? record.studentSex,
      block: record.student.block ?? record.studentBlock,
      dormitory: record.student.dormitory ?? record.studentDormitory,
      room: record.student.room,
      linked: true,
    };
  }
  return {
    id: null as string | null,
    studentId: record.studentNumber ?? "",
    fullName: record.studentName ?? "Unknown student",
    phoneNumber: record.studentPhone,
    department: null as string | null,
    sex: record.studentSex,
    block: record.studentBlock,
    dormitory: record.studentDormitory,
    room: null as string | null,
    linked: false,
  };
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
    student: serializeCaseStudent(record),
    studentLinked: Boolean(record.student),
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
    forwards: record.forwards.map((item) => ({
      id: item.id,
      note: item.note,
      readAt: item.readAt?.toISOString() ?? null,
      createdAt: item.createdAt.toISOString(),
      recipient: item.recipient,
      forwardedBy: item.forwardedBy,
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

type CaseStudentMatch = {
  id: string;
  studentId: string;
  fullName: string;
  phoneNumber: string | null;
  campusId: string;
  department: string;
  sex: "MALE" | "FEMALE" | "OTHER";
  block: string | null;
  dormitory: string | null;
  room: string | null;
};

const studentMatchSelect = {
  id: true,
  studentId: true,
  fullName: true,
  phoneNumber: true,
  campusId: true,
  department: true,
  sex: true,
  block: true,
  dormitory: true,
  room: true,
} as const;

/** Find an existing student by the Student ID entered by the registrar. */
async function findStudentByIdentifier(reference: string): Promise<CaseStudentMatch | null> {
  const value = reference.trim();
  if (!value) return null;
  const normalized = normalizeId(value);
  const student = await prisma.student.findFirst({
    where: {
      OR: [
        { id: value },
        { studentId: { equals: normalized, mode: "insensitive" } },
      ],
    },
    select: studentMatchSelect,
  });
  if (student) return student;
  // Preserve the earlier convenience of resolving a single student by full name.
  const byName = await prisma.student.findMany({
    where: { fullName: { equals: value, mode: "insensitive" } },
    select: studentMatchSelect,
    take: 2,
  });
  return byName.length === 1 ? byName[0]! : null;
}

export type CaseStudentMatchResult = {
  exists: boolean;
  student: (CaseStudentMatch & { campus: { id: string; name: string; code: string } }) | null;
};

/** Look up a Student ID without failing when no record exists (UI pre-check). */
export async function matchCaseStudent(
  actorId: string,
  studentId: string,
): Promise<CaseStudentMatchResult> {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:manage");
  const normalized = normalizeId(studentId);
  if (!normalized) return { exists: false, student: null };
  const student = await findStudentByIdentifier(normalized);
  if (!student) return { exists: false, student: null };
  const campus = await prisma.campus.findUnique({
    where: { id: student.campusId },
    select: { id: true, name: true, code: true },
  });
  return {
    exists: true,
    student: {
      ...student,
      campus: campus ?? { id: student.campusId, name: "", code: "" },
    },
  };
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
  let scope: Prisma.DisciplinaryCaseWhereInput;
  let forwarded = false;
  if (permission === "case:read") {
    if (actor.permissions.has("case:read")) {
      scope = readCampusWhere(actor);
    } else {
      // Targeted access: the case was forwarded to this account by the PF
      // President. It never widens access to any other case.
      const forward =
        actor.permissions.has("case:forwarded:read")
          ? await prisma.caseForward.findFirst({
              where: { caseId, recipientId: actor.id },
              select: { id: true },
            })
          : null;
      if (!forward) {
        throw new CaseModuleError(
          "You are not authorized to perform this disciplinary case operation.",
          403,
          "CASE_PERMISSION_DENIED",
        );
      }
      forwarded = true;
      scope = {};
    }
  } else {
    requireCasePermission(actor, permission);
    scope = campusWhere(actor);
  }
  const record = await prisma.disciplinaryCase.findFirst({
    where: { id: caseId, deletedAt: null, ...scope },
    include: caseDetailInclude,
  });
  if (!record) {
    throw new CaseModuleError("Disciplinary case not found.", 404, "CASE_NOT_FOUND");
  }
  return { actor, record, forwarded };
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

export async function verifyCaseStudent(actorId: string, studentId: string) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:manage");
  const normalized = normalizeId(studentId);
  if (!normalized) {
    throw new CaseModuleError(
      "Enter the student's Student ID.",
      400,
      "VALIDATION_FAILED",
    );
  }
  const student = await prisma.student.findFirst({
    where: {
      AND: [
        campusScopeFilter(actor),
        { studentId: { equals: normalized, mode: "insensitive" } },
      ],
    },
    select: {
      id: true,
      studentId: true,
      fullName: true,
      phoneNumber: true,
      department: true,
      block: true,
      dormitory: true,
      room: true,
      campus: { select: { id: true, name: true, code: true } },
    },
  });
  if (!student) {
    throw new CaseModuleError(
      "No student record matches that Student ID in your authorized campuses. Add the student to the student system first; case registration never creates student records.",
      404,
      "STUDENT_NOT_FOUND",
    );
  }
  return student;
}

export async function listCases(actorId: string, query: CaseQuery) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:read");

  const conditions: Prisma.DisciplinaryCaseWhereInput[] = [
    readCampusWhere(actor),
    { deletedAt: null },
  ];
  const search = optional(query.search);
  if (search) {
    conditions.push({
      OR: [
        { student: { fullName: { contains: search, mode: "insensitive" } } },
        { student: { studentId: { contains: search, mode: "insensitive" } } },
        { student: { phoneNumber: { contains: search, mode: "insensitive" } } },
        { studentName: { contains: search, mode: "insensitive" } },
        { studentNumber: { contains: search, mode: "insensitive" } },
        { studentPhone: { contains: search, mode: "insensitive" } },
        { caseNumber: { contains: search, mode: "insensitive" } },
        { student: { block: { contains: search, mode: "insensitive" } } },
        { student: { dormitory: { contains: search, mode: "insensitive" } } },
        { student: { room: { contains: search, mode: "insensitive" } } },
        { studentBlock: { contains: search, mode: "insensitive" } },
        { studentDormitory: { contains: search, mode: "insensitive" } },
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
  const orderBy: Prisma.DisciplinaryCaseOrderByWithRelationInput[] = (() => {
    switch (query.sort) {
      case "caseNumber":
        return [{ caseNumber: query.direction }];
      case "fullName":
        return [{ studentName: query.direction }, { student: { fullName: query.direction } }];
      case "studentId":
        return [{ studentNumber: query.direction }, { student: { studentId: query.direction } }];
      case "status":
        return [{ status: query.direction }];
      case "createdAt":
        return [{ createdAt: query.direction }];
      default:
        return [{ incidentDate: query.direction }];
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
  const { actor, record, forwarded } = await findAccessibleCase(actorId, caseId, "case:read");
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
    ...(forwarded
      ? [
          prisma.caseForward.updateMany({
            where: { caseId: record.id, recipientId: actor.id, readAt: null },
            data: { readAt: new Date() },
          }),
        ]
      : []),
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
  const student = await findStudentByIdentifier(input.studentId);
  const campusId = optional(input.campusId) ?? student?.campusId;
  if (!campusId) {
    throw new CaseModuleError(
      "Select the campus where the case will be handled.",
      400,
      "CAMPUS_REQUIRED",
    );
  }
  if (!canCaseActorAccessCampus(actor, campusId)) {
    throw new CaseModuleError(
      "You cannot register a case outside your authorized campuses.",
      403,
      "CAMPUS_ACCESS_DENIED",
    );
  }
  const enteredName = optional(input.studentName);
  const enteredPhone = optional(input.studentPhone);
  const enteredBlock = optional(input.studentBlock);
  const enteredDormitory = optional(input.studentDormitory);
  if (!student) {
    // A case may be registered even when the Student ID is not in the student
    // database. The entered identity is stored with the case; no Student row is
    // created. Full name and sex are required for an unlinked case.
    if (!enteredName) {
      throw new CaseModuleError(
        "Enter the student's full name.",
        400,
        "STUDENT_NAME_REQUIRED",
      );
    }
    if (!input.studentSex) {
      throw new CaseModuleError(
        "Select the student's sex.",
        400,
        "STUDENT_SEX_REQUIRED",
      );
    }
  }
  const resolverIds = await validateResolvers(actor, input.resolverIds, campusId);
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
  const studentNumber = student?.studentId ?? normalizeId(input.studentId);
  const studentName = student?.fullName ?? enteredName!;
  const detail = {
    caseNumber,
    studentId: studentNumber,
    studentName,
    studentLinked: Boolean(student),
    caseType: input.caseType.trim(),
    incidentDate: input.incidentDate.toISOString(),
  };

  return prisma.$transaction(async (tx) => {
    const created = await tx.disciplinaryCase.create({
      data: {
        caseNumber,
        studentId: student?.id ?? null,
        studentName,
        studentNumber,
        studentPhone: enteredPhone ?? student?.phoneNumber ?? null,
        studentSex: input.studentSex ?? student?.sex ?? null,
        studentBlock: enteredBlock ?? student?.block ?? null,
        studentDormitory: enteredDormitory ?? student?.dormitory ?? null,
        campusId,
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
      campusId,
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
        campusId,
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

// ───────────────────── Forwarding / deletion (PF President) ─────────────────────

const forwardRecipientRoleNames = ["University President", "University Vice President"] as const;

async function requirePeaceForumPresident(actor: CaseActor) {
  if (!actor.roles.has("Peace Forum President")) {
    throw new CaseModuleError(
      "Only the Peace Forum President can forward or delete disciplinary cases.",
      403,
      "CASE_PERMISSION_DENIED",
    );
  }
}

export async function forwardCaseToPresident(
  actorId: string,
  caseId: string,
  input: { reason: string },
) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:manage");
  await requirePeaceForumPresident(actor);

  const record = await prisma.disciplinaryCase.findFirst({
    where: { id: caseId, deletedAt: null },
    select: {
      id: true,
      caseNumber: true,
      campusId: true,
      studentName: true,
      student: { select: { fullName: true } },
    },
  });
  if (!record) {
    throw new CaseModuleError("Disciplinary case not found.", 404, "CASE_NOT_FOUND");
  }

  const cleanReason = input.reason.trim();
  const forwardedAt = new Date();
  const studentDisplayName = record.student?.fullName ?? record.studentName ?? "student";

  const result = await prisma.$transaction(async (tx) => {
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
    const forwardedIds: string[] = [];
    if (universityPresident) {
      forwardedIds.push(universityPresident.id);
      await tx.caseForward.upsert({
        where: { caseId_recipientId: { caseId: record.id, recipientId: universityPresident.id } },
        update: { forwardedById: actor.id, note: cleanReason, readAt: null, createdAt: forwardedAt },
        create: { caseId: record.id, forwardedById: actor.id, recipientId: universityPresident.id, note: cleanReason },
      });
      await enqueueNotification(tx, {
        dedupeKey: `case:${record.id}:forwarded-up:${forwardedAt.getTime()}`,
        recipientId: universityPresident.id,
        title: "Disciplinary case forwarded to University President",
        message: `Case ${record.caseNumber} (${studentDisplayName}) was forwarded: ${cleanReason}`,
      });
    }
    const detailRecord = await tx.disciplinaryCase.findUniqueOrThrow({
      where: { id: record.id },
      include: caseDetailInclude,
    });
    return {
      case: serializeCaseDetail(detailRecord),
      forwarded: forwardedIds,
    };
  });
  await processNotificationOutbox();
  return result;
}

export async function listForwardRecipients(actorId: string) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:manage");
  await requirePeaceForumPresident(actor);
  const users = await prisma.user.findMany({
    where: {
      status: "ACTIVE",
      roles: {
        some: { role: { name: { in: [...forwardRecipientRoleNames] } } },
      },
    },
    select: {
      id: true,
      fullName: true,
      username: true,
      profilePhotoUpdatedAt: true,
      roles: { select: { role: { select: { name: true } } } },
      campuses: { select: { campus: { select: { id: true, name: true, code: true } } } },
      universityVicePresidentPosition: { select: { id: true, title: true } },
    },
    orderBy: { fullName: "asc" },
  });
  return users.map((user) => ({
    id: user.id,
    fullName: user.fullName,
    username: user.username,
    hasPhoto: Boolean(user.profilePhotoUpdatedAt),
    roles: user.roles.map(({ role }) => role.name),
    campuses: user.campuses.map(({ campus }) => campus),
    position: user.universityVicePresidentPosition,
  }));
}

export async function forwardCase(
  actorId: string,
  caseId: string,
  input: { recipientIds: string[]; note?: string },
) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:manage");
  await requirePeaceForumPresident(actor);

  const record = await prisma.disciplinaryCase.findFirst({
    where: { id: caseId, deletedAt: null },
    select: { id: true, caseNumber: true, campusId: true },
  });
  if (!record) {
    throw new CaseModuleError("Disciplinary case not found.", 404, "CASE_NOT_FOUND");
  }

  const recipientIds = [...new Set(input.recipientIds.filter(Boolean))];
  if (recipientIds.length === 0) {
    throw new CaseModuleError("Choose at least one recipient.", 400, "VALIDATION_FAILED");
  }
  const recipients = await prisma.user.findMany({
    where: {
      id: { in: recipientIds },
      status: "ACTIVE",
      roles: { some: { role: { name: { in: [...forwardRecipientRoleNames] } } } },
    },
    select: {
      id: true,
      fullName: true,
      roles: { select: { role: { select: { name: true } } } },
    },
  });
  if (recipients.length !== recipientIds.length) {
    throw new CaseModuleError(
      "Recipients must be active University President or University Vice President accounts.",
      400,
      "INVALID_RECIPIENT",
    );
  }

  const note = input.note?.trim() || null;
  const includesPresident = recipients.some((recipient) =>
    recipient.roles.some(({ role }) => role.name === "University President"),
  );
  const forwardedAt = new Date();
  const detail = await prisma.$transaction(async (tx) => {
    if (includesPresident) {
      await tx.disciplinaryCase.update({
        where: { id: caseId },
        data: {
          forwardedToPresidentAt: forwardedAt,
          forwardedToPresidentById: actorId,
          forwardReason: note ?? "Forwarded to University President.",
          updatedById: actorId,
        },
      });
    }
    for (const recipient of recipients) {
      await tx.caseForward.upsert({
        where: { caseId_recipientId: { caseId, recipientId: recipient.id } },
        update: { forwardedById: actorId, note, readAt: null, createdAt: forwardedAt },
        create: { caseId, forwardedById: actorId, recipientId: recipient.id, note },
      });
      await enqueueNotification(tx, {
        dedupeKey: `case-forward:${caseId}:${recipient.id}:${forwardedAt.toISOString()}`,
        recipientId: recipient.id,
        title: "Disciplinary case forwarded",
        message: `Case ${record.caseNumber} was forwarded to you by the Peace Forum President.`,
      });
    }
    await recordHistory(tx, {
      caseId,
      campusId: record.campusId,
      caseNumber: record.caseNumber,
      actorId,
      action: "CASE_FORWARDED",
      detail: { recipients: recipients.map(({ id }) => id), note },
    });
    const detailRecord = await tx.disciplinaryCase.findUniqueOrThrow({
      where: { id: caseId },
      include: caseDetailInclude,
    });
    return serializeCaseDetail(detailRecord);
  });
  await processNotificationOutbox();

  return { forwarded: recipients.map(({ id }) => id), case: detail };
}

export async function listForwardedCases(actorId: string) {
  const actor = await getCaseActor(actorId);
  if (!actor.permissions.has("case:forwarded:read")) {
    throw new CaseModuleError(
      "You are not authorized to view forwarded cases.",
      403,
      "CASE_PERMISSION_DENIED",
    );
  }
  const forwards = await prisma.caseForward.findMany({
    where: { recipientId: actor.id, case: { deletedAt: null } },
    include: {
      case: { include: caseListInclude },
      forwardedBy: { select: { id: true, fullName: true, username: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return forwards.map((forward) => ({
    forwardId: forward.id,
    note: forward.note,
    readAt: forward.readAt?.toISOString() ?? null,
    forwardedAt: forward.createdAt.toISOString(),
    forwardedBy: forward.forwardedBy,
    case: serializeCase(forward.case),
  }));
}

export async function deleteCase(
  actorId: string,
  caseId: string,
  reason: string,
) {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:manage");
  await requirePeaceForumPresident(actor);
  const cleanReason = reason.trim();
  if (cleanReason.length < 4) {
    throw new CaseModuleError(
      "Provide a reason of at least four characters for deleting the case.",
      400,
      "VALIDATION_FAILED",
    );
  }
  const record = await prisma.disciplinaryCase.findFirst({
    where: { id: caseId, deletedAt: null },
    select: { id: true, caseNumber: true, campusId: true },
  });
  if (!record) {
    throw new CaseModuleError("Disciplinary case not found.", 404, "CASE_NOT_FOUND");
  }
  await prisma.$transaction(async (tx) => {
    await tx.disciplinaryCase.update({
      where: { id: caseId },
      data: { deletedAt: new Date(), deletedById: actorId },
    });
    await recordHistory(tx, {
      caseId,
      campusId: record.campusId,
      caseNumber: record.caseNumber,
      actorId,
      action: "CASE_DELETED",
      detail: { reason: cleanReason },
    });
  });
  return { ok: true };
}
