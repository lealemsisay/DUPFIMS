import type { Prisma, StudentSex } from "@prisma/client";
import { prisma } from "../prisma";
import { hashPassword } from "../../src/lib/password";
import {
  canAccessCampus,
  campusScopeFilter,
  getStudentActor,
  requireStudentPermission,
} from "./student-access";
import { StudentModuleError } from "./student-errors";
import { parseSpreadsheet } from "./spreadsheet";
import {
  createStudentSchema,
  importAccountRoleNames,
  importStudentSchema,
  studentIdSchema,
  updateStudentSchema,
  type CreateStudentInput,
  type ImportAccountsInput,
  type ImportStudentInput,
  type StudentQuery,
  type UpdateStudentInput,
} from "./student-validation";
import { pfExecutiveRoleNames } from "../messaging/messaging-service";

const exclusiveImportRoles = new Set([
  "Peace Forum President",
  "Peace Forum Vice President",
  "President's Office Chairman",
]);
const universityWideRoles = new Set([
  "Peace Forum President",
  "University President",
  "University Vice President",
  "President's Office Chairman",
]);

const studentInclude = {
  campus: { select: { id: true, name: true, code: true } },
  user: { select: { id: true, username: true } },
  createdBy: { select: { id: true, fullName: true } },
  updatedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.StudentInclude;

type StudentRecord = Prisma.StudentGetPayload<{ include: typeof studentInclude }>;

function optional(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function normalizeId(value: string) {
  return value.trim().toUpperCase();
}

function normalizeSex(value: string) {
  const normalized = value.trim().toUpperCase();
  if (normalized === "M" || normalized === "MALE") return "MALE";
  if (normalized === "F" || normalized === "FEMALE") return "FEMALE";
  if (normalized === "O" || normalized === "OTHER") return "OTHER";
  return "OTHER";
}

function serializeStudent(student: StudentRecord) {
  return {
    id: student.id,
    studentId: student.studentId,
    fullName: student.fullName,
    sex: student.sex,
    phoneNumber: student.phoneNumber,
    campus: student.campus,
    department: student.department,
    program: student.program,
    batch: student.batch,
    academicYear: student.academicYear,
    yearOfStudy: student.yearOfStudy,
    block: student.block,
    dormitory: student.dormitory,
    room: student.room,
    userId: student.userId,
    accountUsername: student.user?.username ?? null,
    createdBy: student.createdBy,
    updatedBy: student.updatedBy,
    createdAt: student.createdAt.toISOString(),
    updatedAt: student.updatedAt.toISOString(),
  };
}

function queryWhere(query: StudentQuery): Prisma.StudentWhereInput {
  const where: Prisma.StudentWhereInput = {};
  const search = optional(query.search);
  if (search) {
    where.OR = [
      { fullName: { contains: search, mode: "insensitive" } },
      { studentId: { contains: search, mode: "insensitive" } },
      { department: { contains: search, mode: "insensitive" } },
      { program: { contains: search, mode: "insensitive" } },
    ];
  }
  if (optional(query.campusId)) where.campusId = query.campusId;
  if (optional(query.department)) where.department = { equals: query.department, mode: "insensitive" };
  if (optional(query.academicYear)) where.academicYear = query.academicYear;
  if (query.sex) where.sex = query.sex;
  return where;
}

function orderBy(query: StudentQuery): Prisma.StudentOrderByWithRelationInput {
  switch (query.sort) {
    case "studentId":
      return { studentId: query.direction };
    case "department":
      return { department: query.direction };
    case "academicYear":
      return { academicYear: query.direction };
    case "campus":
      return { campus: { name: query.direction } };
    case "createdAt":
      return { createdAt: query.direction };
    default:
      return { fullName: query.direction };
  }
}

async function findAccessibleStudent(actorId: string, identifier: string) {
  const actor = await getStudentActor(actorId);
  requireStudentPermission(actor, "student:read");
  const student = await prisma.student.findFirst({
    where: {
      ...campusScopeFilter(actor),
      OR: [{ id: identifier }, { studentId: normalizeId(identifier) }],
    },
    include: studentInclude,
  });
  if (!student) {
    throw new StudentModuleError("Student record not found.", 404, "STUDENT_NOT_FOUND");
  }
  return { actor, student };
}

async function ensureStudentIdAvailable(studentId: string, ignoreId?: string) {
  const existing = await prisma.student.findFirst({
    where: { studentId: { equals: studentId, mode: "insensitive" } },
    select: { id: true },
  });
  if (existing && existing.id !== ignoreId) {
    throw new StudentModuleError(
      "A student with this student ID is already registered.",
      409,
      "DUPLICATE_STUDENT_ID",
    );
  }
}

async function ensureCampus(actorId: string, campusId: string) {
  const actor = await getStudentActor(actorId);
  if (!canAccessCampus(actor, campusId)) {
    throw new StudentModuleError(
      "You cannot register or edit students outside your authorized campuses.",
      403,
      "CAMPUS_ACCESS_DENIED",
    );
  }
  const campus = await prisma.campus.findFirst({
    where: { id: campusId, isActive: true },
    select: { id: true, name: true, code: true },
  });
  if (!campus) {
    throw new StudentModuleError("The selected campus does not exist or is inactive.", 400, "INVALID_CAMPUS");
  }
  return campus;
}

function normalizeCreateInput(input: CreateStudentInput) {
  return {
    studentId: normalizeId(input.studentId),
    fullName: input.fullName.trim(),
    sex: input.sex as StudentSex,
    phoneNumber: optional(input.phoneNumber),
    campusId: input.campusId.trim(),
    department: input.department.trim(),
    program: input.program.trim(),
    batch: optional(input.batch),
    academicYear: input.academicYear.trim(),
    yearOfStudy: input.yearOfStudy ?? null,
    block: optional(input.block),
    dormitory: optional(input.dormitory),
    room: optional(input.room),
  };
}

export async function listStudents(actorId: string, query: StudentQuery) {
  const actor = await getStudentActor(actorId);
  requireStudentPermission(actor, "student:read");
  const where: Prisma.StudentWhereInput = {
    AND: [campusScopeFilter(actor), queryWhere(query)],
  };
  const [total, records] = await Promise.all([
    prisma.student.count({ where }),
    prisma.student.findMany({
      where,
      include: studentInclude,
      orderBy: orderBy(query),
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  return {
    students: records.map(serializeStudent),
    total,
    page: query.page,
    pageSize: query.pageSize,
    pageCount: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

export async function listPeaceForumMembers(
  actorId: string,
  filters: { search?: string; campusId?: string },
) {
  const actor = await getStudentActor(actorId);
  requireStudentPermission(actor, "student:read");

  const search = optional(filters.search)?.toLowerCase() ?? "";
  const campusId = optional(filters.campusId);
  const canReadContact = actor.permissions.has("profile:contact:read");
  const canViewDirectoryProfilePhoto =
    actor.roles.has("System Administrator") ||
    actor.roles.has("University President") ||
    actor.roles.has("President's Office Chairman") ||
    actor.roles.has("Peace Forum President");

  const users = await prisma.user.findMany({
    where: {
      status: "ACTIVE",
      roles: {
        some: { role: { name: { in: [...pfExecutiveRoleNames] } } },
        none: { role: { name: "System Administrator" } },
      },
    },
    select: {
      id: true,
      username: true,
      fullName: true,
      email: true,
      phoneNumber: true,
      status: true,
      profilePhotoUpdatedAt: true,
      roles: {
        select: {
          role: { select: { name: true } },
        },
      },
      campuses: {
        select: {
          isPrimary: true,
          campus: { select: { id: true, name: true, code: true } },
        },
      },
      organizationalUnits: {
        select: {
          organizationalUnit: { select: { id: true, name: true } },
        },
      },
      studentRecords: {
        select: {
          id: true,
          studentId: true,
          department: true,
          program: true,
          phoneNumber: true,
          block: true,
          dormitory: true,
          room: true,
          campus: { select: { id: true, name: true, code: true } },
        },
      },
    },
    orderBy: { fullName: "asc" },
    take: 500,
  });

  const members = users
    .filter((user) => !user.roles.some(({ role }) => role.name === "System Administrator"))
    .map((user) => {
      const studentRecord = user.studentRecords[0] ?? null;
      const campuses =
        user.campuses.length > 0
          ? user.campuses.map(({ campus, isPrimary }) => ({ ...campus, isPrimary }))
          : studentRecord?.campus
            ? [{ ...studentRecord.campus, isPrimary: true }]
            : [];
      const roles = user.roles.map(({ role }) => role.name);
      const units = user.organizationalUnits.map(({ organizationalUnit }) => organizationalUnit.name);
      const allowContact = canReadContact || user.id === actor.id;
      const hasPhoto = Boolean(user.profilePhotoUpdatedAt);
      return {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        status: user.status,
        hasPhoto,
        photoUrl: hasPhoto ? `/api/students/members/${user.id}/photo` : null,
        canViewDirectProfile: canViewDirectoryProfilePhoto || user.id === actor.id,
        photoUpdatedAt: user.profilePhotoUpdatedAt?.toISOString() ?? null,
        roles,
        position: units.length > 0 ? units.join(", ") : roles.join(", "),
        organizationalUnits: units,
        campuses,
        studentRecordId: studentRecord?.id ?? null,
        studentId: studentRecord?.studentId ?? null,
        department: studentRecord?.department ?? null,
        program: studentRecord?.program ?? null,
        block: studentRecord?.block ?? null,
        dormitory: studentRecord?.dormitory ?? null,
        room: studentRecord?.room ?? null,
        email: allowContact ? user.email : null,
        phoneNumber: allowContact ? (user.phoneNumber ?? studentRecord?.phoneNumber ?? null) : null,
        contactsVisible: allowContact,
      };
    })
    .filter((member) => {
      if (campusId && !member.campuses.some((campus) => campus.id === campusId)) {
        return false;
      }
      if (!search) return true;
      const haystack = [
        member.fullName,
        member.username,
        member.studentId ?? "",
        member.position,
        member.department ?? "",
        member.block ?? "",
        member.dormitory ?? "",
        ...member.roles,
        ...member.campuses.map((campus) => `${campus.name} ${campus.code}`),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(search);
    });

  return {
    members,
    total: members.length,
    canViewContacts: canReadContact,
  };
}

export async function getPeaceForumMemberPhoto(actorId: string, memberUserId: string) {
  const actor = await getStudentActor(actorId);
  requireStudentPermission(actor, "student:read");

  const member = await prisma.user.findFirst({
    where: {
      id: memberUserId,
      status: "ACTIVE",
      roles: {
        some: { role: { name: { in: [...pfExecutiveRoleNames] } } },
        none: { role: { name: "System Administrator" } },
      },
    },
    select: {
      profilePhoto: true,
      profilePhotoMimeType: true,
      profilePhotoUpdatedAt: true,
    },
  });

  if (!member?.profilePhoto || !member.profilePhotoMimeType) {
    throw new StudentModuleError("Member profile photo not found.", 404, "MEMBER_PHOTO_NOT_FOUND");
  }

  return member;
}

export async function getStudent(actorId: string, identifier: string) {
  const { student } = await findAccessibleStudent(actorId, identifier);
  const [history, cases] = await Promise.all([
    prisma.studentHistory.findMany({
      where: { recordId: student.id },
      include: { actor: { select: { id: true, fullName: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.disciplinaryCase.findMany({
      where: { studentId: student.id },
      select: {
        id: true,
        caseNumber: true,
        status: true,
        summary: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  return {
    ...serializeStudent(student),
    history: history.map((entry) => ({
      id: entry.id,
      action: entry.action,
      detail: entry.detail,
      actor: entry.actor?.fullName ?? null,
      createdAt: entry.createdAt.toISOString(),
    })),
    cases: cases.map((item) => ({
      ...item,
      createdAt: item.createdAt.toISOString(),
    })),
  };
}

export async function createStudent(actorId: string, input: CreateStudentInput) {
  const actor = await getStudentActor(actorId);
  requireStudentPermission(actor, "student:manage");
  const parsed = createStudentSchema.parse(input);
  const data = normalizeCreateInput(parsed);
  await ensureStudentIdAvailable(data.studentId);
  await ensureCampus(actorId, data.campusId);

  const created = await prisma.$transaction(async (transaction) => {
    const student = await transaction.student.create({
      data: { ...data, createdById: actorId, updatedById: actorId },
      include: studentInclude,
    });
    await transaction.studentHistory.create({
      data: {
        recordId: student.id,
        actorId,
        action: "STUDENT_REGISTERED",
        detail: { studentId: student.studentId },
      },
    });
    await transaction.auditLog.create({
      data: {
        actorId,
        campusId: student.campusId,
        action: "STUDENT_REGISTERED",
        entityType: "Student",
        entityId: student.id,
        detail: { studentId: student.studentId, fullName: student.fullName },
      },
    });
    return student;
  });

  return serializeStudent(created);
}

export async function updateStudent(
  actorId: string,
  identifier: string,
  input: UpdateStudentInput,
) {
  const actor = await getStudentActor(actorId);
  requireStudentPermission(actor, "student:manage");
  const parsed = updateStudentSchema.parse(input);
  const { student } = await findAccessibleStudent(actorId, identifier);

  const changes: Record<string, { before: unknown; after: unknown }> = {};
  const data: Prisma.StudentUncheckedUpdateInput = { updatedById: actorId };
  if (parsed.studentId !== undefined) {
    const studentId = normalizeId(parsed.studentId);
    await ensureStudentIdAvailable(studentId, student.id);
    if (studentId !== student.studentId) {
      changes.studentId = { before: student.studentId, after: studentId };
      data.studentId = studentId;
    }
  }
  for (const field of [
    "fullName",
    "department",
    "program",
    "academicYear",
  ] as const) {
    const value = parsed[field];
    if (value !== undefined && value.trim() !== student[field]) {
      changes[field] = { before: student[field], after: value.trim() };
      data[field] = value.trim();
    }
  }
  if (parsed.sex !== undefined && parsed.sex !== student.sex) {
    changes.sex = { before: student.sex, after: parsed.sex };
    data.sex = parsed.sex;
  }
  for (const field of ["phoneNumber", "batch", "block", "dormitory", "room"] as const) {
    const value = optional(parsed[field]);
    if (parsed[field] !== undefined && value !== student[field]) {
      changes[field] = { before: student[field], after: value };
      data[field] = value;
    }
  }
  if (parsed.yearOfStudy !== undefined && parsed.yearOfStudy !== student.yearOfStudy) {
    changes.yearOfStudy = { before: student.yearOfStudy, after: parsed.yearOfStudy };
    data.yearOfStudy = parsed.yearOfStudy;
  }
  if (parsed.campusId !== undefined && parsed.campusId.trim() !== student.campusId) {
    const campusId = parsed.campusId.trim();
    await ensureCampus(actorId, campusId);
    changes.campusId = { before: student.campusId, after: campusId };
    data.campusId = campusId;
  }

  if (Object.keys(changes).length === 0) return serializeStudent(student);

  const updated = await prisma.$transaction(async (transaction) => {
    const record = await transaction.student.update({
      where: { id: student.id },
      data,
      include: studentInclude,
    });
    await transaction.studentHistory.create({
      data: {
        recordId: student.id,
        actorId,
        action: "STUDENT_UPDATED",
        detail: JSON.parse(JSON.stringify({ changes })) as Prisma.InputJsonValue,
      },
    });
    await transaction.auditLog.create({
      data: {
        actorId,
        campusId: record.campusId,
        action: "STUDENT_UPDATED",
        entityType: "Student",
        entityId: record.id,
        detail: { fields: Object.keys(changes) },
      },
    });
    return record;
  });

  return serializeStudent(updated);
}

export const exportHeaders = [
  "Student ID",
  "Full name",
  "Sex",
  "Phone number",
  "Campus",
  "Department",
  "Program",
  "Batch",
  "Academic year",
  "Year of study",
  "Block",
  "Dormitory",
  "Room",
  "Registered at",
];

export async function exportStudents(actorId: string, query: StudentQuery) {
  const actor = await getStudentActor(actorId);
  requireStudentPermission(actor, "student:read");
  const where: Prisma.StudentWhereInput = {
    AND: [campusScopeFilter(actor), queryWhere(query)],
  };
  const records = await prisma.student.findMany({
    where,
    include: studentInclude,
    orderBy: orderBy(query),
    take: 5000,
  });

  return records.map((student) => [
    student.studentId,
    student.fullName,
    student.sex,
    student.phoneNumber ?? "",
    student.campus.name,
    student.department,
    student.program,
    student.batch ?? "",
    student.academicYear,
    student.yearOfStudy,
    student.block ?? "",
    student.dormitory ?? "",
    student.room ?? "",
    student.createdAt.toISOString(),
  ]);
}

type ImportRow = {
  rowNumber: number;
  values: Record<string, string>;
  student?: ImportStudentInput;
  errors: string[];
  duplicate: boolean;
  accountConflict: boolean;
};

type ImportPreview = {
  headers: string[];
  rows: ImportRow[];
  validCount: number;
  errors: string[];
  roleName: string;
  roleId: string | null;
  positionIds: string[];
  campusNames: Array<{ id: string; name: string; code: string }>;
};

const importAliases: Record<string, string> = {
  studentid: "studentId",
  id: "studentId",
  studentnumber: "studentId",
  fullname: "fullName",
  name: "fullName",
  studentname: "fullName",
  sex: "sex",
  gender: "sex",
  phone: "phoneNumber",
  phonenumber: "phoneNumber",
  mobile: "phoneNumber",
  campus: "campus",
  campusid: "campus",
  campuscode: "campus",
  campusname: "campus",
  department: "department",
  dept: "department",
  program: "program",
  programme: "program",
  batch: "batch",
  academicyear: "academicYear",
  year: "academicYear",
  yearofstudy: "yearOfStudy",
  level: "yearOfStudy",
  block: "block",
  dormitory: "dormitory",
  dorm: "dormitory",
  room: "room",
};

function normalizedHeader(header: string) {
  return header.toLowerCase().replace(/[^a-z0-9]/g, "");
}

async function checkDuplicateIds(ids: string[]) {
  if (ids.length === 0) return new Set<string>();
  const rows = await prisma.$queryRaw<Array<{ studentid: string }>>`
    SELECT UPPER("studentId") AS studentid FROM "Student"
    WHERE UPPER("studentId") = ANY(${ids}::text[])
  `;
  return new Set(rows.map((row) => row.studentid));
}

async function checkConflictingUsernames(usernames: string[]) {
  if (usernames.length === 0) return new Set<string>();
  const rows = await prisma.$queryRaw<Array<{ username: string }>>`
    SELECT UPPER("username") AS username FROM "User"
    WHERE UPPER("username") = ANY(${usernames}::text[])
  `;
  return new Set(rows.map((row) => row.username));
}

async function resolveAccountSetup(roleName: string, rowCount: number) {
  if (!(importAccountRoleNames as readonly string[]).includes(roleName)) {
    throw new StudentModuleError("Select a valid role for the created accounts.", 400, "INVALID_ROLE");
  }
  const role = await prisma.role.findUnique({
    where: { name: roleName },
    select: { id: true, name: true },
  });
  if (!role) {
    throw new StudentModuleError("The selected role is not configured.", 404, "ROLE_NOT_FOUND");
  }
  if (exclusiveImportRoles.has(roleName)) {
    const incumbent = await prisma.userRole.findFirst({
      where: { roleId: role.id },
      select: { user: { select: { username: true } } },
    });
    if (incumbent) {
      throw new StudentModuleError(
        `The ${roleName} role already belongs to @${incumbent.user.username}.`,
        409,
        "ROLE_UNAVAILABLE",
      );
    }
    if (rowCount > 1) {
      throw new StudentModuleError(
        `Only one ${roleName} account can be created per import.`,
        400,
        "ROLE_LIMIT",
      );
    }
  }
  if (roleName !== "University Vice President") return { role, positionIds: [] as string[] };

  const positions = await prisma.universityVicePresidentPosition.findMany({
    where: { isActive: true, assignedUserId: null },
    orderBy: { positionNumber: "asc" },
    select: { id: true },
  });
  if (positions.length < rowCount) {
    throw new StudentModuleError(
      "There are not enough free University Vice President positions for this import.",
      409,
      "POSITION_LIMIT",
    );
  }
  return { role, positionIds: positions.slice(0, rowCount).map(({ id }) => id) };
}

export async function validateImport(actorId: string, input: ImportAccountsInput): Promise<ImportPreview> {
  const actor = await getStudentActor(actorId);
  requireStudentPermission(actor, "student:import");
  let table;
  try {
    table = parseSpreadsheet(input.fileName, input.contentBase64);
  } catch (error) {
    throw new StudentModuleError(
      error instanceof Error ? error.message : "The uploaded file could not be read.",
      400,
      "INVALID_FILE",
    );
  }

  const campuses = await prisma.campus.findMany({
    where: actor.campusIds === null ? { isActive: true } : { id: { in: actor.campusIds }, isActive: true },
    select: { id: true, name: true, code: true },
    orderBy: { name: "asc" },
  });
  if (campuses.length === 0) {
    throw new StudentModuleError("No active campus is available for this import.", 403, "CAMPUS_ACCESS_DENIED");
  }

  const mapped = table.rows.map((row, index) => {
    const values: Record<string, string> = {};
    for (const [header, value] of Object.entries(row)) {
      const key = importAliases[normalizedHeader(header)];
      if (key && !values[key]) values[key] = value;
    }
    return { rowNumber: table.rowNumbers[index], values };
  });

  const ids = mapped
    .map((row) => optional(row.values.studentId))
    .filter((value): value is string => Boolean(value))
    .map(normalizeId);
  const seenIds = new Set<string>();
  const repeatedIds = new Set<string>();
  for (const id of ids) {
    if (seenIds.has(id)) repeatedIds.add(id);
    seenIds.add(id);
  }
  const [duplicates, conflicts] = await Promise.all([
    checkDuplicateIds(ids),
    input.createAccounts ? checkConflictingUsernames(ids) : Promise.resolve(new Set<string>()),
  ]);

  let positionIds: string[] = [];
  if (input.createAccounts) {
    const setup = await resolveAccountSetup(input.roleName, mapped.length);
    if (input.roleName === "University Vice President" && mapped.length > 0) {
      if (input.positionId) {
        const position = await prisma.universityVicePresidentPosition.findFirst({
          where: { id: input.positionId, isActive: true, assignedUserId: null },
          select: { id: true },
        });
        if (!position || mapped.length > 1) {
          throw new StudentModuleError(
            "A specified position can be used for only one imported Vice President; omit it to auto-assign.",
            409,
            "POSITION_LIMIT",
          );
        }
        positionIds = [position.id];
      } else {
        positionIds = setup.positionIds;
      }
    }
  }
  const role = await prisma.role.findUnique({
    where: { name: input.roleName },
    select: { id: true },
  });

  const rows: ImportRow[] = mapped.map(({ rowNumber, values }) => {
    const errors: string[] = [];
    const campusKey = optional(values.campus);
    const campus = campusKey
      ? campuses.find((item) =>
          [item.id, item.code, item.name].some(
            (candidate) => candidate.toLocaleLowerCase("en-US") === campusKey.toLocaleLowerCase("en-US"),
          ),
        )
      : campuses[0];

    const studentId = optional(values.studentId);
    if (!studentId) errors.push("Student ID is required.");
    else if (!studentIdSchema.safeParse(studentId).success) errors.push("Student ID is invalid.");
    const normalizedStudentId = studentId ? normalizeId(studentId) : "";
    const duplicate =
      normalizedStudentId.length > 0 &&
      (duplicates.has(normalizedStudentId) || repeatedIds.has(normalizedStudentId));
    if (duplicate) errors.push("Student ID is already registered or repeated in the file.");
    const accountConflict =
      input.createAccounts && normalizedStudentId.length > 0 && conflicts.has(normalizedStudentId);
    if (accountConflict) errors.push("An account with this ID already exists.");

    const sex = optional(values.sex);
    const year = optional(values.yearOfStudy);
    const yearNumber = year ? Number(year) : null;
    if (year && (Number.isNaN(yearNumber) || !Number.isInteger(yearNumber))) {
      errors.push("Year of study must be a whole number.");
    }

    const raw = {
      studentId: normalizedStudentId,
      fullName: values.fullName ?? "",
      sex: normalizeSex(sex ?? ""),
      phoneNumber: optional(values.phoneNumber),
      campusId: campus?.id ?? "",
      department: values.department ?? "",
      program: values.program ?? "Not specified",
      batch: optional(values.batch),
      academicYear: values.academicYear ?? "Not specified",
      yearOfStudy: yearNumber,
      block: optional(values.block),
      dormitory: optional(values.dormitory),
      room: optional(values.room),
    };
    const parsed = importStudentSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] ?? "row";
        errors.push(`${String(field)}: ${issue.message}`);
      }
    }

    return {
      rowNumber,
      values,
      student: parsed.success ? parsed.data : undefined,
      errors,
      duplicate,
      accountConflict,
    };
  });

  const mappedHeaders = new Set(table.headers.map((header) => importAliases[normalizedHeader(header)]));
  const topErrors =
    mappedHeaders.has("studentId") && mappedHeaders.has("fullName") && mappedHeaders.has("department")
      ? []
      : ["The file must include Student ID (or ID), Full name (or Name), and Department columns."];

  return {
    headers: table.headers,
    rows,
    validCount: rows.filter((row) => row.errors.length === 0).length,
    errors: topErrors,
    roleName: input.roleName,
    roleId: role?.id ?? null,
    positionIds,
    campusNames: campuses,
  };
}

export async function importStudents(actorId: string, input: ImportAccountsInput) {
  const actor = await getStudentActor(actorId);
  requireStudentPermission(actor, "student:manage");
  requireStudentPermission(actor, "student:import");
  const preview = await validateImport(actorId, input);
  if (preview.errors.length > 0 || preview.rows.some((row) => row.errors.length > 0)) {
    throw new StudentModuleError(
      "Fix the highlighted file errors before importing.",
      400,
      "IMPORT_VALIDATION_FAILED",
    );
  }

  let positionIndex = 0;
  const imported: Array<{ studentId: string; accountUsername: string | null }> = [];
  await prisma.$transaction(async (transaction) => {
    for (const row of preview.rows) {
      const data = normalizeCreateInput(row.student!);
      const student = await transaction.student.create({
        data: { ...data, createdById: actorId, updatedById: actorId },
        select: { id: true, studentId: true, campusId: true, fullName: true },
      });

      let accountUsername: string | null = null;
      if (input.createAccounts) {
        const user = await transaction.user.create({
          data: {
            username: data.studentId,
            fullName: data.fullName,
            phoneNumber: data.phoneNumber,
            passwordHash: await hashPassword(data.studentId),
            status: "ACTIVE",
            mustChangePassword: true,
            roles: { create: { roleId: preview.roleId! } },
            ...(universityWideRoles.has(input.roleName)
              ? {}
              : {
                  campuses: {
                    create: { campusId: data.campusId, isPrimary: true },
                  },
                }),
          },
          select: { id: true, username: true },
        });
        accountUsername = user.username;

        if (input.roleName === "University Vice President") {
          const positionId = preview.positionIds[positionIndex];
          positionIndex += 1;
          await transaction.universityVicePresidentPosition.update({
            where: { id: positionId },
            data: { assignedUserId: user.id },
          });
          await transaction.auditLog.create({
            data: {
              actorId,
              action: "POSITION_ASSIGNED",
              entityType: "UniversityVicePresidentPosition",
              entityId: positionId,
              detail: { assignedUserId: user.id, assignedDuring: "STUDENT_IMPORT" },
            },
          });
        }
        await transaction.student.update({
          where: { id: student.id },
          data: { userId: user.id },
        });
        await transaction.auditLog.create({
          data: {
            actorId,
            action: "STUDENT_ACCOUNT_CREATED",
            entityType: "User",
            entityId: user.id,
            detail: {
              username: user.username,
              role: input.roleName,
              initialPasswordIsStudentId: true,
              mustChangePassword: true,
            },
          },
        });
      }

      await transaction.studentHistory.create({
        data: {
          recordId: student.id,
          actorId,
          action: "STUDENT_IMPORTED",
          detail: {
            fileName: input.fileName,
            roleName: input.createAccounts ? input.roleName : null,
            accountUsername,
          },
        },
      });
      await transaction.auditLog.create({
        data: {
          actorId,
          campusId: student.campusId,
          action: "STUDENT_IMPORTED",
          entityType: "Student",
          entityId: student.id,
          detail: { studentId: student.studentId, fullName: student.fullName },
        },
      });
      imported.push({ studentId: student.studentId, accountUsername });
    }
  });

  return {
    imported: imported.length,
    accountsCreated: imported.filter((item) => item.accountUsername).length,
    students: imported,
  };
}
