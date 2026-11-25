import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { StudentModuleError } from "./student-errors";

export type StudentActor = {
  id: string;
  roles: Set<string>;
  permissions: Set<string>;
  campusIds: string[] | null;
};

export async function getStudentActor(userId: string): Promise<StudentActor> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      status: true,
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
  });

  if (!user || user.status !== "ACTIVE") {
    throw new Error("The authenticated account could not be found.");
  }

  const roles = new Set(user.roles.map(({ role }) => role.name));
  const permissions = new Set(
    user.roles.flatMap(({ role }) =>
      role.permissions.map(({ permission }) => permission.key),
    ),
  );
  const isGlobal = user.roles.some(({ role }) => role.isGlobal);

  if (isGlobal) {
    return { id: userId, roles, permissions, campusIds: null };
  }

  const campusIds = new Set(user.campuses.map(({ campusId }) => campusId));
  if (roles.has("President's Representative")) {
    campusIds.clear();
    const now = new Date();
    const delegations = await prisma.delegation.findMany({
      where: {
        delegateId: userId,
        startsAt: { lte: now },
        endsAt: { gte: now },
        revokedAt: null,
        grantor: { roles: { some: { role: { name: "Peace Forum President" } } } },
      },
      select: { campusId: true },
    });
    for (const delegation of delegations) campusIds.add(delegation.campusId);
  }

  return { id: userId, roles, permissions, campusIds: [...campusIds] };
}

export function campusScopeFilter(actor: StudentActor): Prisma.StudentWhereInput {
  return actor.campusIds === null ? {} : { campusId: { in: actor.campusIds } };
}

export function canAccessCampus(actor: StudentActor, campusId: string) {
  return actor.campusIds === null || actor.campusIds.includes(campusId);
}

export function requireStudentPermission(
  actor: StudentActor,
  permission: "student:read" | "student:manage" | "student:import",
) {
  if (!actor.permissions.has(permission)) {
    throw new StudentModuleError(
      "You are not authorized to perform this student operation.",
      403,
      "STUDENT_PERMISSION_DENIED",
    );
  }
}
