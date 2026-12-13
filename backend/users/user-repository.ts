import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import {
  enqueueNotification,
  processNotificationOutbox,
} from "../notifications/notification-repository";
import {
  exclusiveRoleNames,
  visibleRoleNamesFor,
  type UserDirectoryRole,
} from "./assignable-roles";

export class AccountAuthorizationError extends Error {
  constructor(message: string, readonly status = 403) {
    super(message);
    this.name = "AccountAuthorizationError";
  }
}

export class ExclusiveRoleAlreadyAssignedError extends Error {
  constructor(roleName: string) {
    super(`The ${roleName} role is already assigned to an account.`);
    this.name = "ExclusiveRoleAlreadyAssignedError";
  }
}

export class UsernameAlreadyInUseError extends Error {
  constructor() {
    super("That username is already in use.");
    this.name = "UsernameAlreadyInUseError";
  }
}

const userSelect = {
  id: true,
  username: true,
  email: true,
  fullName: true,
  phoneNumber: true,
  status: true,
  mustChangePassword: true,
  isProtectedAccount: true,
  lastLoginAt: true,
  profilePhotoUpdatedAt: true,
  createdAt: true,
  updatedAt: true,
  roles: {
    select: { role: { select: { id: true, name: true } } },
  },
  campuses: {
    select: { campus: { select: { id: true, name: true, code: true } } },
  },
  organizationalUnits: {
    select: {
      organizationalUnit: { select: { id: true, name: true } },
    },
  },
  universityVicePresidentPosition: {
    select: {
      id: true,
      title: true,
      isActive: true,
    },
  },
} satisfies Prisma.UserSelect;

export async function listUsers(
  actorRole: UserDirectoryRole,
  filters: {
    search?: string;
    roleId?: string;
    campusId?: string;
    status?: "ACTIVE" | "INACTIVE" | "SUSPENDED" | "LOCKED" | "ARCHIVED";
  },
  page: number,
  pageSize: number,
) {
  const where: Prisma.UserWhereInput = {
    status: { notIn: ["PENDING_AUTHORIZATION", "REJECTED"] },
    roles: {
      some: {
        role: { name: { in: [...visibleRoleNamesFor(actorRole)] } },
      },
    },
    ...(filters.status ? { status: filters.status } : {}),
    ...(actorRole !== "System Administrator"
      ? {
          NOT: [
            {
              roles: {
                some: { role: { name: "System Administrator" } },
              },
            },
          ],
        }
      : {}),
    ...(filters.roleId
      ? {
          AND: [
            {
              roles: {
                some: { role: { name: { in: [...visibleRoleNamesFor(actorRole)] } } },
              },
            },
            { roles: { some: { roleId: filters.roleId } } },
          ],
        }
      : {}),
    ...(filters.campusId
      ? { campuses: { some: { campusId: filters.campusId } } }
      : {}),
    ...(filters.search
      ? {
          OR: [
            { fullName: { contains: filters.search, mode: "insensitive" } },
            { username: { contains: filters.search, mode: "insensitive" } },
            { email: { contains: filters.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const [total, users] = await prisma.$transaction([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: userSelect,
      orderBy: [{ fullName: "asc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  return {
    total,
    users: users.map((user) => ({
      ...user,
      hasPhoto: Boolean(user.profilePhotoUpdatedAt),
    })),
  };
}

export function getUser(id: string) {
  return prisma.user.findUnique({
    where: { id },
    select: userSelect,
  });
}

export function getUserOptions() {
  return prisma.$transaction([
    prisma.role.findMany({
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.campus.findMany({
      select: { id: true, name: true, code: true, isActive: true },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    }),
    prisma.organizationalUnit.findMany({
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
}

export function getAssignableRole(roleId: string) {
  return prisma.role.findUnique({
    where: { id: roleId },
    select: { id: true, name: true },
  });
}

export function getCampus(id: string) {
  return prisma.campus.findFirst({
    where: { id, isActive: true },
    select: { id: true, name: true },
  });
}

export function getOrganizationalUnit(id: string) {
  return prisma.organizationalUnit.findUnique({
    where: { id },
    select: { id: true, name: true },
  });
}

export function getOrganizationalUnitByName(name: string) {
  return prisma.organizationalUnit.findUnique({
    where: { name },
    select: { id: true, name: true },
  });
}

export async function updateUserRecord(
  actorId: string,
  userId: string,
  data: {
    fullName: string;
    email: string | null;
    phoneNumber: string | null;
    campusId: string | null;
    organizationalUnitId: string | null;
  },
) {
  return prisma.$transaction(async (transaction) => {
    const current = await transaction.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (
      current?.status === "PENDING_AUTHORIZATION" ||
      current?.status === "REJECTED"
    ) {
      throw new AccountAuthorizationError(
        "Pending or rejected account requests must be decided through account approvals.",
      );
    }
    await transaction.user.update({
      where: { id: userId },
      data: {
        fullName: data.fullName,
        email: data.email,
        phoneNumber: data.phoneNumber,
        campuses: {
          deleteMany: {},
          ...(data.campusId
            ? {
                create: {
                  campus: { connect: { id: data.campusId } },
                  isPrimary: true,
                },
              }
            : {}),
        },
        organizationalUnits: {
          deleteMany: {},
          ...(data.organizationalUnitId
            ? {
                create: {
                  organizationalUnit: {
                    connect: { id: data.organizationalUnitId },
                  },
                },
              }
            : {}),
        },
      },
    });
    const updated = await transaction.user.findUniqueOrThrow({
      where: { id: userId },
      select: userSelect,
    });
    await transaction.auditLog.create({
      data: {
        actorId,
        action: "USER_UPDATED",
        entityType: "User",
        entityId: userId,
        detail: { fullName: data.fullName, campusId: data.campusId },
      },
    });
    return updated;
  });
}

export async function renameUserRecord(
  actorId: string,
  userId: string,
  username: string,
) {
  const normalizedUsername = username.toLocaleLowerCase("en-US");
  return prisma.$transaction(async (transaction) => {
    const current = await transaction.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (
      current?.status === "PENDING_AUTHORIZATION" ||
      current?.status === "REJECTED"
    ) {
      throw new AccountAuthorizationError(
        "Pending or rejected account requests must be decided through account approvals.",
      );
    }
    const conflictingUser = await transaction.user.findFirst({
      where: {
        username: { equals: normalizedUsername, mode: "insensitive" },
        id: { not: userId },
      },
      select: { id: true },
    });
    const conflictingRequest = await transaction.userAccountRequest.findFirst({
      where: {
        status: "PENDING_APPROVAL",
        username: { equals: normalizedUsername, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (conflictingUser || conflictingRequest) {
      throw new UsernameAlreadyInUseError();
    }
    const existing = await transaction.user.findUniqueOrThrow({
      where: { id: userId },
      select: { username: true },
    });
    await transaction.user.update({
      where: { id: userId },
      data: { username: normalizedUsername },
    });
    const updated = await transaction.user.findUniqueOrThrow({
      where: { id: userId },
      select: userSelect,
    });
    await transaction.auditLog.create({
      data: {
        actorId,
        action: "USERNAME_CHANGED",
        entityType: "User",
        entityId: userId,
        detail: {
          previousUsername: existing.username,
          username: normalizedUsername,
        },
      },
    });
    return updated;
  });
}

export async function changeUserRole(
  actorId: string,
  userId: string,
  roleId: string,
  roleName: string,
  organizationalUnitId: string | null,
  reason?: string,
) {
  const updatedUser = await prisma.$transaction(async (transaction) => {
    const current = await transaction.user.findUnique({
      where: { id: userId },
      select: { status: true, fullName: true, username: true },
    });
    if (
      current?.status === "PENDING_AUTHORIZATION" ||
      current?.status === "REJECTED"
    ) {
      throw new AccountAuthorizationError(
        "Pending or rejected account requests must be decided through account approvals.",
      );
    }
    const previousRoles = await transaction.userRole.findMany({
      where: { userId },
      select: { role: { select: { name: true } } },
    });
    const previousRoleNames = previousRoles.map(({ role }) => role.name);
    if ((exclusiveRoleNames as readonly string[]).includes(roleName)) {
      const existingRoleAssignment = await transaction.userRole.count({
        where: { roleId, userId: { not: userId } },
      });
      if (existingRoleAssignment > 0) {
        throw new ExclusiveRoleAlreadyAssignedError(roleName);
      }
    }
    await transaction.userRole.deleteMany({ where: { userId } });
    await transaction.userRole.create({
      data: {
        userId,
        roleId,
        ...((exclusiveRoleNames as readonly string[]).includes(roleName)
          ? { exclusiveKey: roleId }
          : {}),
      },
    });
    await transaction.userOrganizationalUnit.deleteMany({ where: { userId } });
    if (organizationalUnitId) {
      await transaction.userOrganizationalUnit.create({
        data: { userId, organizationalUnitId },
      });
    }
    await transaction.auditLog.create({
      data: {
        actorId,
        action: "USER_ROLE_CHANGED",
        entityType: "User",
        entityId: userId,
        detail: {
          // Keep `role` for backward compatibility; add explicit previous/new.
          role: roleName,
          newRole: roleName,
          previousRoles: previousRoleNames,
          previousRole: previousRoleNames[0] ?? null,
          reason: reason ?? null,
        },
      },
    });

    const universityPresident = await transaction.user.findFirst({
      where: {
        status: "ACTIVE",
        roles: { some: { role: { name: "University President" } } },
      },
      select: { id: true },
    });
    if (universityPresident && current) {
      const previousLabel = previousRoleNames[0] ?? "Unassigned";
      await enqueueNotification(transaction, {
        dedupeKey: `user-role-changed:${userId}:${roleId}:${Date.now()}`,
        recipientId: universityPresident.id,
        title: "User role changed",
        message: `${current.fullName} (@${current.username}) role changed from ${previousLabel} to ${roleName}${reason ? `: ${reason}` : "."}`,
      });
    }

    return transaction.user.findUniqueOrThrow({
      where: { id: userId },
      select: userSelect,
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  await processNotificationOutbox();
  return updatedUser;
}

export async function changeUserStatus(
  actorId: string,
  userId: string,
  status: "ACTIVE" | "INACTIVE" | "SUSPENDED" | "ARCHIVED",
) {
  const updatedUser = await prisma.$transaction(async (transaction) => {
    // Phase 1A: no ordinary user-management path may activate, reopen or alter
    // accounts awaiting authorization (or rejected accounts). Only
    // `decideAccountRequest`, called after authorized verification, may set
    // PENDING_AUTHORIZATION -> ACTIVE. Blocks System Administrator bypass too.
    const current = await transaction.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (current?.status === "PENDING_AUTHORIZATION" || current?.status === "REJECTED") {
      throw new AccountAuthorizationError(
        "Pending or rejected account requests must be decided through account approvals.",
      );
    }
    const updated = await transaction.user.update({
      where: { id: userId },
      data: { status },
      select: userSelect,
    });
    if (status !== "ACTIVE") {
      await transaction.userSession.deleteMany({ where: { userId } });
    }
    await transaction.auditLog.create({
      data: {
        actorId,
        action:
          status === "ACTIVE"
            ? "USER_ACTIVATED"
            : status === "SUSPENDED"
              ? "USER_SUSPENDED"
              : status === "ARCHIVED"
                ? "USER_ARCHIVED"
                : "USER_DEACTIVATED",
        entityType: "User",
        entityId: userId,
        detail: { status, previousStatus: current?.status ?? null },
      },
    });
    if (status === "SUSPENDED") {
      const universityPresident = await transaction.user.findFirst({
        where: {
          status: "ACTIVE",
          roles: { some: { role: { name: "University President" } } },
        },
        select: { id: true },
      });
      if (universityPresident) {
        await enqueueNotification(transaction, {
          dedupeKey: `user-suspended:${userId}:${Date.now()}`,
          recipientId: universityPresident.id,
          title: "Account suspended",
          message: `Account ${updated.fullName} (@${updated.username}) has been suspended.`,
        });
      }
    }
    return updated;
  });
  await processNotificationOutbox();
  return updatedUser;
}

export const LOGIN_LOCKOUT_THRESHOLD = 5;
export const LOGIN_LOCKOUT_MINUTES = 15;

export async function recordFailedLogin(userId: string) {
  const lockedUntil = new Date(Date.now() + LOGIN_LOCKOUT_MINUTES * 60_000);
  return prisma.$transaction(async (transaction) => {
    const updated = await transaction.user.update({
      where: { id: userId },
      data: { failedLoginAttempts: { increment: 1 } },
      select: { failedLoginAttempts: true },
    });
    const locked = updated.failedLoginAttempts >= LOGIN_LOCKOUT_THRESHOLD;
    if (locked) {
      await transaction.user.update({
        where: { id: userId },
        data: {
          failedLoginAttempts: 0,
          lockedUntil,
          status: "LOCKED",
        },
      });
      await transaction.userSession.deleteMany({ where: { userId } });
    }
    await transaction.auditLog.create({
      data: {
        actorId: userId,
        action: locked ? "ACCOUNT_LOCKED" : "LOGIN_FAILED",
        entityType: "User",
        entityId: userId,
        detail: locked
          ? {
              attempts: updated.failedLoginAttempts,
              lockedUntil: lockedUntil.toISOString(),
            }
          : { attempts: updated.failedLoginAttempts },
      },
    });
    return { locked, lockedUntil: locked ? lockedUntil : null };
  });
}

export async function recordSuccessfulLogin(userId: string, status: string) {
  return prisma.$transaction(async (transaction) => {
    const unlocked = status === "LOCKED";
    const updated = await transaction.user.update({
      where: { id: userId },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        ...(unlocked ? { status: "ACTIVE" as const } : {}),
      },
      select: { status: true },
    });
    if (unlocked) {
      await transaction.auditLog.create({
        data: {
          actorId: userId,
          action: "ACCOUNT_UNLOCKED",
          entityType: "User",
          entityId: userId,
          detail: { status: "ACTIVE" },
        },
      });
    }
    await transaction.auditLog.create({
      data: {
        actorId: userId,
        action: "LOGIN",
        entityType: "User",
        entityId: userId,
        detail: { previousStatus: status, newStatus: updated.status },
      },
    });
    return updated;
  });
}

export async function resetUserPassword(
  actorId: string,
  userId: string,
  passwordHash: string,
) {
  return prisma.$transaction(async (transaction) => {
    const current = await transaction.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (
      current?.status === "PENDING_AUTHORIZATION" ||
      current?.status === "REJECTED"
    ) {
      throw new AccountAuthorizationError(
        "Pending or rejected account requests must be decided through account approvals.",
      );
    }
    const updated = await transaction.user.update({
      where: { id: userId },
      data: { passwordHash, mustChangePassword: true },
      select: userSelect,
    });
    await transaction.userSession.deleteMany({ where: { userId } });
    await transaction.auditLog.create({
      data: {
        actorId,
        action: "USER_PASSWORD_RESET",
        entityType: "User",
        entityId: userId,
        detail: { mustChangePassword: true },
      },
    });
    return updated;
  });
}

export function getUserAudit(userId: string) {
  return prisma.auditLog.findMany({
    where: { entityType: "User", entityId: userId },
    select: {
      id: true,
      action: true,
      detail: true,
      createdAt: true,
      actor: { select: { id: true, username: true, fullName: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

export function listUserDelegations(userId: string) {
  return prisma.delegation.findMany({
    where: { delegateId: userId },
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      revokedAt: true,
      campus: { select: { id: true, name: true, code: true } },
      grantor: { select: { fullName: true, username: true } },
    },
    orderBy: { startsAt: "desc" },
  });
}

export async function createUserDelegation(
  actorId: string,
  userId: string,
  campusId: string,
  startsAt: Date,
  endsAt: Date,
) {
  return prisma.$transaction(async (transaction) => {
    const delegation = await transaction.delegation.create({
      data: {
        grantorId: actorId,
        delegateId: userId,
        campusId,
        startsAt,
        endsAt,
      },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        revokedAt: true,
        campus: { select: { id: true, name: true, code: true } },
        grantor: { select: { fullName: true, username: true } },
      },
    });
    await transaction.auditLog.createMany({
      data: [
        {
          actorId,
          campusId,
          action: "DELEGATION_CREATED",
          entityType: "Delegation",
          entityId: delegation.id,
          detail: { delegateId: userId, startsAt, endsAt },
        },
        {
          actorId,
          campusId,
          action: "REPRESENTATIVE_DELEGATED",
          entityType: "User",
          entityId: userId,
          detail: {
            delegationId: delegation.id,
            campus: delegation.campus.name,
            startsAt,
            endsAt,
          },
        },
      ],
    });
    return delegation;
  });
}

export async function revokeUserDelegation(
  actorId: string,
  userId: string,
  delegationId: string,
) {
  return prisma.$transaction(async (transaction) => {
    const existing = await transaction.delegation.findFirst({
      where: { id: delegationId, delegateId: userId, revokedAt: null },
      select: { campusId: true },
    });
    if (!existing) return false;
    await transaction.delegation.update({
      where: { id: delegationId },
      data: { revokedAt: new Date() },
    });
    await transaction.auditLog.createMany({
      data: [
        {
          actorId,
          campusId: existing.campusId,
          action: "DELEGATION_REVOKED",
          entityType: "Delegation",
          entityId: delegationId,
          detail: { delegateId: userId },
        },
        {
          actorId,
          campusId: existing.campusId,
          action: "REPRESENTATIVE_DELEGATION_REVOKED",
          entityType: "User",
          entityId: userId,
          detail: { delegationId },
        },
      ],
    });
    return true;
  });
}
