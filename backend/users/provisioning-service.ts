import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { hashPassword } from "../../src/lib/password";
import {
  exclusiveRoleNames,
  systemAdministratorProvisionableRoleNames,
  universityLeadershipRoleNames,
  universityWideCampusRoleNames,
} from "./assignable-roles";
import type { z } from "zod";
import type {
  provisionUserSchema,
  positionUpdateSchema,
  positionAssignmentSchema,
  positionReassignmentSchema,
  positionStatusSchema,
  presidentSuccessionSchema,
} from "./provisioning-validation";

export class ProvisioningError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ProvisioningError";
  }
}

const provisionableRoleNames = new Set<string>(
  systemAdministratorProvisionableRoleNames,
);
const exclusiveRoles = new Set<string>(exclusiveRoleNames);
const universityWideCampusRoles = new Set<string>(universityWideCampusRoleNames);

const positionSelect = {
  id: true,
  title: true,
  description: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  assignedUser: {
    select: {
      id: true,
      username: true,
      fullName: true,
      email: true,
      status: true,
    },
  },
} satisfies Prisma.UniversityVicePresidentPositionSelect;

export function listPositions() {
  return prisma.universityVicePresidentPosition.findMany({
    select: positionSelect,
    orderBy: { positionNumber: "asc" },
  });
}

export function getPositionHistory(positionId: string) {
  return prisma.auditLog.findMany({
    where: { entityType: "UniversityVicePresidentPosition", entityId: positionId },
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

async function getPosition(positionId: string) {
  const position = await prisma.universityVicePresidentPosition.findUnique({
    where: { id: positionId },
    select: positionSelect,
  });
  if (!position) {
    throw new ProvisioningError("University Vice President position not found.", 404);
  }
  return position;
}

export async function updatePosition(
  actorId: string,
  positionId: string,
  input: z.infer<typeof positionUpdateSchema>,
) {
  const position = await getPosition(positionId);
  const changes: string[] = [];
  if (
    input.title !== undefined &&
    input.title !== null &&
    input.title !== position.title
  ) {
    changes.push("POSITION_TITLE_CHANGED");
  }
  if (input.description !== undefined && input.description !== position.description) {
    changes.push("POSITION_DESCRIPTION_CHANGED");
  }
  if (changes.length === 0) {
    return position;
  }

  return prisma.$transaction(async (transaction) => {
    const updated = await transaction.universityVicePresidentPosition.update({
      where: { id: positionId },
      data: {
        ...(input.title !== undefined && input.title !== null
          ? { title: input.title }
          : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
      select: positionSelect,
    });
    await transaction.auditLog.create({
      data: {
        actorId,
        action: changes.length === 2 ? "POSITION_UPDATED" : changes[0],
        entityType: "UniversityVicePresidentPosition",
        entityId: positionId,
        detail: {
          previousTitle: position.title,
          newTitle: updated.title,
          previousDescription: position.description,
          newDescription: updated.description,
        },
      },
    });
    return updated;
  });
}

export async function assignPosition(
  actorId: string,
  positionId: string,
  input: z.infer<typeof positionAssignmentSchema>,
) {
  const position = await getPosition(positionId);
  if (!position.isActive) {
    throw new ProvisioningError(
      "Deactivated positions cannot be assigned. Activate the position first.",
      409,
    );
  }
  if (position.assignedUser && position.assignedUser.id !== input.userId) {
    throw new ProvisioningError(
      "This position is already assigned to another University Vice President account.",
      409,
    );
  }
  if (position.assignedUser?.id === input.userId) {
    return position;
  }

  return prisma
    .$transaction(
      async (transaction) => {
        const user = await transaction.user.findUnique({
          where: { id: input.userId },
          select: {
            id: true,
            username: true,
            fullName: true,
            status: true,
            roles: { select: { role: { select: { name: true } } } },
          },
        });
        if (!user || user.status !== "ACTIVE") {
          throw new ProvisioningError(
            "The selected account does not exist or is not active.",
            400,
          );
        }
        if (
          !user.roles.some(({ role }) => role.name === "University Vice President")
        ) {
          throw new ProvisioningError(
            "Only University Vice President accounts can be assigned to a position.",
            400,
          );
        }
        const existingAssignment = await transaction.universityVicePresidentPosition.findFirst({
          where: { assignedUserId: user.id },
          select: { id: true },
        });
        if (existingAssignment && existingAssignment.id !== positionId) {
          throw new ProvisioningError(
            "This account already holds another University Vice President position.",
            409,
          );
        }

        const updated = await transaction.universityVicePresidentPosition.update({
          where: { id: positionId },
          data: { assignedUserId: user.id },
          select: positionSelect,
        });
        await transaction.auditLog.create({
          data: {
            actorId,
            action: "POSITION_ASSIGNED",
            entityType: "UniversityVicePresidentPosition",
            entityId: positionId,
            detail: {
              assignedUserId: user.id,
              assignedUsername: user.username,
            },
          },
        });
        return updated;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch((error: unknown) => {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ProvisioningError(
          "This position is already assigned to another University Vice President account.",
          409,
        );
      }
      throw error;
    });
}

export async function reassignPosition(
  actorId: string,
  fromPositionId: string,
  input: z.infer<typeof positionReassignmentSchema>,
) {
  const [fromPosition, toPosition] = await Promise.all([
    getPosition(fromPositionId),
    getPosition(input.toPositionId),
  ]);
  if (fromPosition.id === toPosition.id) {
    throw new ProvisioningError(
      "Select a different destination position.",
      400,
    );
  }
  if (!fromPosition.assignedUser) {
    throw new ProvisioningError(
      "This position does not have an assigned vice president to reassign.",
      409,
    );
  }
  if (!toPosition.isActive) {
    throw new ProvisioningError(
      "Deactivated positions cannot receive a reassignment. Activate the position first.",
      409,
    );
  }
  if (toPosition.assignedUser) {
    throw new ProvisioningError(
      "The destination position is already assigned to another University Vice President account.",
      409,
    );
  }

  const assignedUser = fromPosition.assignedUser;
  return prisma
    .$transaction(
      async (transaction) => {
        const released = await transaction.universityVicePresidentPosition.update({
          where: { id: fromPosition.id },
          data: { assignedUserId: null },
          select: positionSelect,
        });
        const updated = await transaction.universityVicePresidentPosition.update({
          where: { id: toPosition.id },
          data: { assignedUserId: assignedUser.id },
          select: positionSelect,
        });
        await transaction.auditLog.createMany({
          data: [
            {
              actorId,
              action: "POSITION_REASSIGNED",
              entityType: "UniversityVicePresidentPosition",
              entityId: fromPosition.id,
              detail: {
                fromPositionId: fromPosition.id,
                toPositionId: toPosition.id,
                assignedUserId: assignedUser.id,
                assignedUsername: assignedUser.username,
              },
            },
            {
              actorId,
              action: "POSITION_REASSIGNED",
              entityType: "UniversityVicePresidentPosition",
              entityId: toPosition.id,
              detail: {
                fromPositionId: fromPosition.id,
                toPositionId: toPosition.id,
                assignedUserId: assignedUser.id,
                assignedUsername: assignedUser.username,
              },
            },
          ],
        });
        return { from: released, to: updated };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch((error: unknown) => {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ProvisioningError(
          "The destination position is already assigned to another University Vice President account.",
          409,
        );
      }
      throw error;
    });
}

export async function transferPeaceForumPresidency(
  actorId: string,
  input: z.infer<typeof presidentSuccessionSchema>,
) {
  const role = await prisma.role.findUnique({
    where: { name: "Peace Forum President" },
    select: { id: true },
  });
  if (!role) {
    throw new ProvisioningError(
      "The Peace Forum President role has not been seeded.",
      409,
    );
  }

  const incumbentAssignment = await prisma.userRole.findFirst({
    where: { roleId: role.id },
    select: {
      user: {
        select: { id: true, username: true, fullName: true, status: true },
      },
    },
  });
  const incumbent = incumbentAssignment?.user;
  if (!incumbent) {
    throw new ProvisioningError(
      "No active Peace Forum President was found to transfer the presidency from.",
      409,
    );
  }

  const successor = await prisma.user.findUnique({
    where: { id: input.successorUserId },
    select: {
      id: true,
      username: true,
      fullName: true,
      status: true,
      roles: { select: { roleId: true } },
    },
  });
  if (!successor || successor.status !== "ACTIVE") {
    throw new ProvisioningError(
      "The selected successor must be an active user account.",
      400,
    );
  }
  if (successor.id === incumbent.id) {
    throw new ProvisioningError(
      "The selected account is already the Peace Forum President.",
      400,
    );
  }
  if (successor.roles.some(({ roleId }) => roleId === role.id)) {
    throw new ProvisioningError(
      "The selected account already holds the Peace Forum President role.",
      409,
    );
  }

  return prisma.$transaction(
    async (transaction) => {
      await transaction.userRole.delete({
        where: {
          userId_roleId: { userId: incumbent.id, roleId: role.id },
        },
      });
      await transaction.userRole.create({
        data: {
          userId: successor.id,
          roleId: role.id,
          exclusiveKey: role.id,
        },
      });
      await transaction.user.update({
        where: { id: incumbent.id },
        data: {
          status: "INACTIVE",
          sessions: { deleteMany: {} },
        },
      });
      await transaction.auditLog.createMany({
        data: [
          {
            actorId,
            action: "PEACE_FORUM_PRESIDENT_SUCCESSION",
            entityType: "User",
            entityId: incumbent.id,
            detail: {
              predecessorUserId: incumbent.id,
              predecessorUsername: incumbent.username,
              successorUserId: successor.id,
              successorUsername: successor.username,
              reason: input.reason,
            },
          },
          {
            actorId,
            action: "PEACE_FORUM_PRESIDENT_SUCCESSION",
            entityType: "User",
            entityId: successor.id,
            detail: {
              predecessorUserId: incumbent.id,
              predecessorUsername: incumbent.username,
              successorUserId: successor.id,
              successorUsername: successor.username,
              reason: input.reason,
            },
          },
        ],
      });
      return {
        predecessor: { id: incumbent.id, username: incumbent.username },
        successor: { id: successor.id, username: successor.username },
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

export async function setPositionStatus(
  actorId: string,
  positionId: string,
  input: z.infer<typeof positionStatusSchema>,
) {
  const position = await getPosition(positionId);
  if (position.isActive === input.isActive) {
    return position;
  }

  return prisma.$transaction(async (transaction) => {
    const updated = await transaction.universityVicePresidentPosition.update({
      where: { id: positionId },
      data: { isActive: input.isActive },
      select: positionSelect,
    });
    await transaction.auditLog.create({
      data: {
        actorId,
        action: input.isActive ? "POSITION_ACTIVATED" : "POSITION_DEACTIVATED",
        entityType: "UniversityVicePresidentPosition",
        entityId: positionId,
        detail: {
          title: position.title,
          assignedUserId: position.assignedUser?.id ?? null,
        },
      },
    });
    return updated;
  });
}

export async function provisionLeadershipAccount(
  actorId: string,
  input: z.infer<typeof provisionUserSchema>,
) {
  const role = await prisma.role.findUnique({
    where: { id: input.roleId },
    select: { id: true, name: true },
  });
  if (!role || !provisionableRoleNames.has(role.name)) {
    throw new ProvisioningError(
      "The selected role cannot be provisioned by the System Administrator.",
      400,
    );
  }

  const requiresPosition = role.name === "University Vice President";
  if (requiresPosition !== Boolean(input.positionId)) {
    throw new ProvisioningError(
      requiresPosition
        ? "Select one of the five configured University Vice President positions for this account."
        : "A University Vice President position cannot be selected for this role.",
      400,
    );
  }

  return prisma
    .$transaction(
      async (transaction) => {
        const [existingUser, existingPendingRequest] = await Promise.all([
          transaction.user.findFirst({
            where: {
              OR: [
                { username: { equals: input.username, mode: "insensitive" } },
                { email: { equals: input.email, mode: "insensitive" } },
              ],
            },
            select: { id: true },
          }),
          transaction.userAccountRequest.findFirst({
            where: {
              status: "PENDING_APPROVAL",
              OR: [
                { username: { equals: input.username, mode: "insensitive" } },
                { email: { equals: input.email, mode: "insensitive" } },
              ],
            },
            select: { id: true },
          }),
        ]);
        if (existingUser || existingPendingRequest) {
          throw new ProvisioningError(
            "That username or email address is already in use or pending approval. Existing accounts were not changed.",
            409,
          );
        }

        if (universityWideCampusRoles.has(role.name) && input.campusId) {
          throw new ProvisioningError(
            "This role serves all campuses and cannot be assigned to a single campus.",
            400,
          );
        }
        if (input.campusId) {
          const campus = await transaction.campus.findFirst({
            where: { id: input.campusId, isActive: true },
            select: { id: true },
          });
          if (!campus) {
            throw new ProvisioningError(
              "The selected campus does not exist or is inactive.",
              400,
            );
          }
        }

        let assignedPositionId: string | null = null;
        let assignedPositionTitle: string | null = null;
        if (requiresPosition) {
          const president = await transaction.user.findFirst({
            where: {
              status: "ACTIVE",
              roles: { some: { role: { name: "Peace Forum President" } } },
            },
            select: { id: true },
          });
          if (!president) {
            throw new ProvisioningError(
              "Provision the Peace Forum President account before creating University Vice President accounts.",
              409,
            );
          }

          const position = await transaction.universityVicePresidentPosition.findUnique({
            where: { id: input.positionId! },
            select: { id: true, title: true, isActive: true, assignedUserId: true },
          });
          if (!position) {
            throw new ProvisioningError(
              "University Vice President position not found.",
              404,
            );
          }
          if (!position.isActive) {
            throw new ProvisioningError(
              "Deactivated positions cannot be assigned. Activate the position first.",
              409,
            );
          }
          if (position.assignedUserId) {
            throw new ProvisioningError(
              "This position is already assigned to another University Vice President account.",
              409,
            );
          }
          assignedPositionId = position.id;
          assignedPositionTitle = position.title;
        }

        if (exclusiveRoles.has(role.name)) {
          const incumbent = await transaction.userRole.findFirst({
            where: { roleId: role.id },
            select: { user: { select: { username: true } } },
          });
          if (incumbent) {
            throw new ProvisioningError(
              role.name === "Peace Forum President"
                ? `The Peace Forum President role is already assigned to @${incumbent.user.username}. Use the documented succession procedure for replacement.`
                : `The ${role.name} role is already assigned to @${incumbent.user.username}.`,
              409,
            );
          }
        }

        const user = await transaction.user.create({
          data: {
            username: input.username,
            email: input.email,
            fullName: input.fullName,
            phoneNumber: input.phoneNumber,
            passwordHash: await hashPassword(input.password),
            status: "ACTIVE",
            mustChangePassword: true,
            roles: {
              create: {
                roleId: role.id,
                ...(exclusiveRoles.has(role.name) ? { exclusiveKey: role.id } : {}),
              },
            },
            ...(input.campusId
              ? {
                  campuses: {
                    create: { campusId: input.campusId, isPrimary: true },
                  },
                }
              : {}),
          },
          select: { id: true, username: true },
        });

        if (assignedPositionId) {
          await transaction.universityVicePresidentPosition.update({
            where: { id: assignedPositionId },
            data: { assignedUserId: user.id },
          });
          await transaction.auditLog.create({
            data: {
              actorId,
              action: "POSITION_ASSIGNED",
              entityType: "UniversityVicePresidentPosition",
              entityId: assignedPositionId,
              detail: {
                assignedUserId: user.id,
                assignedUsername: user.username,
                assignedDuring: "INITIAL_LEADERSHIP_ACCOUNT_PROVISIONED",
              },
            },
          });
        }

        await transaction.auditLog.create({
          data: {
            actorId,
            action: "INITIAL_LEADERSHIP_ACCOUNT_PROVISIONED",
            entityType: "User",
            entityId: user.id,
            detail: {
              username: user.username,
              role: role.name,
              positionId: assignedPositionId,
              positionTitle: assignedPositionTitle,
              campusId: input.campusId ?? null,
            },
          },
        });

        return transaction.user.findUniqueOrThrow({
          where: { id: user.id },
          select: {
            id: true,
            username: true,
            email: true,
            fullName: true,
            phoneNumber: true,
            status: true,
            mustChangePassword: true,
            createdAt: true,
            roles: { select: { role: { select: { id: true, name: true } } } },
            campuses: {
              select: { campus: { select: { id: true, name: true, code: true } } },
            },
            universityVicePresidentPosition: {
              select: { id: true, title: true, isActive: true },
            },
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch((error: unknown) => {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ProvisioningError(
          "That username or email address is already in use.",
          409,
        );
      }
      throw error;
    });
}

export function isUniversityLeadershipRoleName(roleName: string) {
  return (universityLeadershipRoleNames as readonly string[]).includes(roleName);
}
