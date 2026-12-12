import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import {
  enqueueNotification,
  processNotificationOutbox,
} from "../notifications/notification-repository";
import {
  exclusiveRoleNames,
  organizationalUnitRoleNames,
  universityWideCampusRoleNames,
} from "./assignable-roles";

const requestSelect = {
  id: true,
  username: true,
  email: true,
  fullName: true,
  phoneNumber: true,
  positionId: true,
  role: { select: { id: true, name: true } },
  campus: { select: { id: true, name: true, code: true } },
  organizationalUnit: { select: { id: true, name: true } },
  position: {
    select: { id: true, positionNumber: true, title: true, isActive: true },
  },
  status: true,
  decisionReason: true,
  createdAt: true,
  updatedAt: true,
  decidedAt: true,
  requester: {
    select: { id: true, username: true, fullName: true, email: true },
  },
  approvedUser: {
    select: { id: true, username: true, status: true },
  },
  decisions: {
    select: {
      id: true,
      action: true,
      reason: true,
      previousStatus: true,
      newStatus: true,
      createdAt: true,
      actor: { select: { id: true, username: true, fullName: true } },
    },
    orderBy: { createdAt: "asc" as const },
  },
} satisfies Prisma.UserAccountRequestSelect;

export type AccountRequestInput = {
  username: string;
  email: string;
  fullName: string;
  phoneNumber: string | null;
  password: string;
  roleId: string;
  campusId: string | null;
  organizationalUnitId: string | null;
  positionId?: string | null;
};

export class AccountRequestRepositoryError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AccountRequestRepositoryError";
  }
}

function assertNoDuplicateAccount(
  existingUser: { id: string } | null,
  existingRequest: { id: string } | null,
) {
  if (existingUser || existingRequest) {
    throw new AccountRequestRepositoryError(
      "That username or email address is already in use or pending approval.",
      409,
    );
  }
}

async function findActiveChairman(transaction: Prisma.TransactionClient) {
  return transaction.user.findFirst({
    where: {
      status: "ACTIVE",
      roles: { some: { role: { name: "President's Office Chairman" } } },
    },
    select: { id: true },
  });
}

function isUniqueConstraintError(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function createAccountRequest(
  requesterId: string,
  input: Omit<AccountRequestInput, "password"> & {
    passwordHash: string;
  },
) {
  const createdRequest = await prisma
    .$transaction(
      async (transaction) => {
        const [existingUser, existingRequest, chairman] = await Promise.all([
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
              status: { in: ["PENDING_APPROVAL", "RETURNED_FOR_CORRECTION"] },
              OR: [
                { username: { equals: input.username, mode: "insensitive" } },
                { email: { equals: input.email, mode: "insensitive" } },
              ],
            },
            select: { id: true },
          }),
          findActiveChairman(transaction),
        ]);
        assertNoDuplicateAccount(existingUser, existingRequest);

        // Phase 1A: a real PENDING_AUTHORIZATION account is stored immediately
        // with passwordHash on User, without roles, campus, org-unit, exclusiveKey,
        // or VP position. Those are finalized only upon Chairman authorization.
        const pendingUser = await transaction.user.create({
          data: {
            username: input.username,
            email: input.email,
            fullName: input.fullName,
            phoneNumber: input.phoneNumber,
            passwordHash: input.passwordHash,
            status: "PENDING_AUTHORIZATION",
            mustChangePassword: true,
          },
          select: { id: true },
        });

        const targetRoleRow = await transaction.role.findUnique({
          where: { id: input.roleId },
          select: { name: true },
        });
        const isUniversityVpRequest = targetRoleRow?.name === "University Vice President";
        const approverRecipientId = isUniversityVpRequest
          ? await getUniversityPresidentId(transaction)
          : chairman?.id;
        const submitReason = isUniversityVpRequest
          ? "Submitted for University President approval."
          : "Submitted for President's Office Chairman approval.";
        const now = new Date();
        const request = await transaction.userAccountRequest.create({
          data: {
            requesterId,
            username: input.username,
            email: input.email,
            fullName: input.fullName,
            phoneNumber: input.phoneNumber,
            passwordHash: input.passwordHash,
            roleId: input.roleId,
            campusId: input.campusId,
            organizationalUnitId: input.organizationalUnitId,
            positionId: input.positionId ?? null,
            approvedUserId: pendingUser.id,
            decisions: {
              create: {
                actorId: requesterId,
                action: "SUBMITTED",
                reason: submitReason,
                previousStatus: null,
                newStatus: "PENDING_APPROVAL",
              },
            },
          },
          select: requestSelect,
        });

        if (approverRecipientId) {
          await enqueueNotification(transaction, {
            dedupeKey: `account-request:${request.id}:submitted:${approverRecipientId}`,
            recipientId: approverRecipientId,
            title: "Account request awaiting approval",
            message: `${request.fullName} requested an account as ${request.role.name}.`,
          });
        }

        await transaction.auditLog.create({
          data: {
            actorId: requesterId,
            action: "ACCOUNT_REQUEST_SUBMITTED",
            entityType: "UserAccountRequest",
            entityId: request.id,
            detail: {
              username: request.username,
              role: request.role.name,
              campus: request.campus?.code ?? null,
              positionId: request.positionId,
              approvedUserId: pendingUser.id,
              previousStatus: null,
              newStatus: "PENDING_APPROVAL",
              accountPreviousStatus: null,
              accountNewStatus: "PENDING_AUTHORIZATION",
              reason: submitReason,
              timestamp: now.toISOString(),
              creator: requesterId,
              requester: requesterId,
            },
          },
        });
        return request;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch((error: unknown) => {
      if (isUniqueConstraintError(error)) {
        throw new AccountRequestRepositoryError(
          "That username or email address is already in use or pending approval.",
          409,
        );
      }
      throw error;
    });
  await processNotificationOutbox();
  return createdRequest;
}

export async function listAccountRequests(input: {
  requesterId?: string;
  approverScope?: "UNIVERSITY_VICE_PRESIDENT" | "PEACE_FORUM" | null;
  status?: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "RETURNED_FOR_CORRECTION";
}) {
  const scopeFilter: Prisma.UserAccountRequestWhereInput =
    input.approverScope === "UNIVERSITY_VICE_PRESIDENT"
      ? {
          OR: [
            { role: { name: "University Vice President" } },
            ...(input.requesterId ? [{ requesterId: input.requesterId }] : []),
          ],
        }
      : input.approverScope === "PEACE_FORUM"
        ? {
            OR: [
              { role: { name: { not: "University Vice President" } } },
              ...(input.requesterId ? [{ requesterId: input.requesterId }] : []),
            ],
          }
        : input.requesterId
          ? { requesterId: input.requesterId }
          : {};
  return prisma.userAccountRequest.findMany({
    where: {
      ...scopeFilter,
      ...(input.status ? { status: input.status } : {}),
    },
    select: requestSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
  });
}

export function getAccountRequest(requestId: string) {
  return prisma.userAccountRequest.findUnique({
    where: { id: requestId },
    select: requestSelect,
  });
}

export async function updateReturnedAccountRequest(
  requestId: string,
  requesterId: string,
  input: Omit<AccountRequestInput, "password"> & {
    passwordHash: string;
  },
) {
  const resubmittedRequest = await prisma
    .$transaction(
      async (transaction) => {
        const request = await transaction.userAccountRequest.findUnique({
          where: { id: requestId },
          select: { id: true, requesterId: true, status: true, approvedUserId: true },
        });
        if (!request || request.requesterId !== requesterId) {
          throw new AccountRequestRepositoryError("Account request not found.", 404);
        }
        if (request.status !== "RETURNED_FOR_CORRECTION") {
          throw new AccountRequestRepositoryError(
            "Only a request returned for correction can be edited.",
            409,
          );
        }

        const [existingUser, existingRequest] = await Promise.all([
          transaction.user.findFirst({
            where: {
              OR: [
                { username: { equals: input.username, mode: "insensitive" } },
                { email: { equals: input.email, mode: "insensitive" } },
              ],
              ...(request.approvedUserId ? { id: { not: request.approvedUserId } } : {}),
            },
            select: { id: true },
          }),
          transaction.userAccountRequest.findFirst({
            where: {
              id: { not: requestId },
              status: { in: ["PENDING_APPROVAL", "RETURNED_FOR_CORRECTION"] },
              OR: [
                { username: { equals: input.username, mode: "insensitive" } },
                { email: { equals: input.email, mode: "insensitive" } },
              ],
            },
            select: { id: true },
          }),
        ]);
        assertNoDuplicateAccount(existingUser, existingRequest);

        const resubmitReason = "Updated and resubmitted for approval.";
        const now = new Date();
        const updated = await transaction.userAccountRequest.update({
          where: { id: requestId },
          data: {
            username: input.username,
            email: input.email,
            fullName: input.fullName,
            phoneNumber: input.phoneNumber,
            passwordHash: input.passwordHash,
            roleId: input.roleId,
            campusId: input.campusId,
            organizationalUnitId: input.organizationalUnitId,
            positionId: input.positionId ?? null,
            status: "PENDING_APPROVAL",
            decisionReason: null,
            decidedAt: null,
            decisions: {
              create: {
                actorId: requesterId,
                action: "RESUBMITTED",
                reason: resubmitReason,
                previousStatus: "RETURNED_FOR_CORRECTION",
                newStatus: "PENDING_APPROVAL",
              },
            },
          },
          select: requestSelect,
        });

        if (request.approvedUserId) {
          await transaction.user.update({
            where: { id: request.approvedUserId },
            data: {
              username: input.username,
              email: input.email,
              fullName: input.fullName,
              phoneNumber: input.phoneNumber,
              passwordHash: input.passwordHash,
              status: "PENDING_AUTHORIZATION",
              mustChangePassword: true,
            },
          });
          await transaction.userSession.deleteMany({
            where: { userId: request.approvedUserId },
          });
        }

        const isUniversityVpRequest = updated.role.name === "University Vice President";
        const approverRecipientId = isUniversityVpRequest
          ? await getUniversityPresidentId(transaction)
          : (await findActiveChairman(transaction))?.id;
        const latestDecisionId = updated.decisions.at(-1)?.id ?? now.toISOString();
        const notifyRecipients = new Set(
          [approverRecipientId, requesterId].filter((id): id is string => Boolean(id)),
        );
        for (const recipientId of notifyRecipients) {
          await enqueueNotification(transaction, {
            dedupeKey: `account-request:${requestId}:resubmitted:${latestDecisionId}:${recipientId}`,
            recipientId,
            title:
              recipientId === approverRecipientId
                ? "Updated account request awaiting approval"
                : "Account request resubmitted",
            message: `${updated.fullName} resubmitted an account request as ${updated.role.name}.`,
          });
        }

        await transaction.auditLog.create({
          data: {
            actorId: requesterId,
            action: "ACCOUNT_REQUEST_RESUBMITTED",
            entityType: "UserAccountRequest",
            entityId: requestId,
            detail: {
              username: updated.username,
              role: updated.role.name,
              campus: updated.campus?.code ?? null,
              positionId: updated.positionId,
              approvedUserId: request.approvedUserId,
              previousStatus: "RETURNED_FOR_CORRECTION",
              newStatus: "PENDING_APPROVAL",
              accountPreviousStatus: "PENDING_AUTHORIZATION",
              accountNewStatus: "PENDING_AUTHORIZATION",
              reason: resubmitReason,
              timestamp: now.toISOString(),
              creator: requesterId,
              requester: requesterId,
            },
          },
        });
        return updated;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch((error: unknown) => {
      if (isUniqueConstraintError(error)) {
        throw new AccountRequestRepositoryError(
          "That username or email address is already in use or pending approval.",
          409,
        );
      }
      throw error;
    });
  await processNotificationOutbox();
  return resubmittedRequest;
}

export async function decideAccountRequest(
  requestId: string,
  chairmanId: string,
  decision: "APPROVED" | "REJECTED" | "RETURNED_FOR_CORRECTION",
  reason: string,
) {
  // Defence in depth: the repository verifies whether the actor is an active
  // University President (for University Vice President accounts) or active
  // President's Office Chairman (for Peace Forum and non-UVP accounts), both
  // holding users:approve.
  const authorizer = await prisma.user.findUnique({
    where: { id: chairmanId },
    select: {
      status: true,
      roles: {
        select: {
          role: {
            select: {
              name: true,
              permissions: { select: { permission: { select: { key: true } } } },
            },
          },
        },
      },
    },
  });
  const isChairman =
    authorizer?.status === "ACTIVE" &&
    authorizer.roles.some(
      ({ role }) =>
        role.name === "President's Office Chairman" &&
        role.permissions.some(({ permission }) => permission.key === "users:approve"),
    );
  const isUniversityPresident =
    authorizer?.status === "ACTIVE" &&
    authorizer.roles.some(
      ({ role }) =>
        role.name === "University President" &&
        role.permissions.some(({ permission }) => permission.key === "users:approve"),
    );
  if (!isChairman && !isUniversityPresident) {
    throw new AccountRequestRepositoryError(
      "Only the President's Office Chairman or University President can decide account requests.",
      403,
    );
  }
  if (decision !== "APPROVED" && !reason.trim()) {
    throw new AccountRequestRepositoryError(
      "A reason is required for this decision.",
      400,
    );
  }

  const decisionResult = await prisma
    .$transaction(
      async (transaction) => {
        const request = await transaction.userAccountRequest.findUnique({
          where: { id: requestId },
          select: {
            id: true,
            requesterId: true,
            username: true,
            email: true,
            fullName: true,
            phoneNumber: true,
            passwordHash: true,
            roleId: true,
            campusId: true,
            organizationalUnitId: true,
            approvedUserId: true,
            positionId: true,
            status: true,
            role: { select: { name: true } },
            campus: { select: { code: true } },
            approvedUser: { select: { id: true, status: true } },
          },
        });
        if (!request) {
          throw new AccountRequestRepositoryError("Account request not found.", 404);
        }
        const isUniversityVpRequest =
          request.role.name === "University Vice President";
        if (isUniversityVpRequest && !isUniversityPresident) {
          throw new AccountRequestRepositoryError(
            "Only the University President can approve or decide University Vice President account requests.",
            403,
          );
        }
        if (!isUniversityVpRequest && !isChairman) {
          throw new AccountRequestRepositoryError(
            "Only the President's Office Chairman can approve or decide Peace Forum account requests.",
            403,
          );
        }
        if (request.requesterId === chairmanId) {
          throw new AccountRequestRepositoryError(
            "You cannot decide your own account request.",
            403,
          );
        }
        if (request.status !== "PENDING_APPROVAL") {
          throw new AccountRequestRepositoryError(
            "This account request is no longer pending approval.",
            409,
          );
        }

        const now = new Date();
        let approvedUserId: string | null = request.approvedUserId ?? null;
        if (decision === "APPROVED") {
          const roleRequiresUnit = (
            organizationalUnitRoleNames as readonly string[]
          ).includes(request.role.name);
          const roleIsUniversityWide = (
            universityWideCampusRoleNames as readonly string[]
          ).includes(request.role.name);
          const roleRequiresPosition =
            request.role.name === "University Vice President";

          const [campus, organizationalUnit] = await Promise.all([
            request.campusId
              ? transaction.campus.findFirst({
                  where: { id: request.campusId, isActive: true },
                  select: { id: true },
                })
              : null,
            request.organizationalUnitId
              ? transaction.organizationalUnit.findUnique({
                  where: { id: request.organizationalUnitId },
                  select: { name: true },
                })
              : null,
          ]);
          if (
            (Boolean(request.campusId) && !campus) ||
            (roleIsUniversityWide && Boolean(request.campusId)) ||
            (roleRequiresUnit && !request.campusId) ||
            roleRequiresUnit !== Boolean(request.organizationalUnitId) ||
            request.role.name === "System Administrator" ||
            (request.organizationalUnitId &&
              organizationalUnit?.name !== request.role.name) ||
            roleRequiresPosition !== Boolean(request.positionId)
          ) {
            throw new AccountRequestRepositoryError(
              "The requested role, campus, or position assignment is no longer valid. Return the request for correction.",
              409,
            );
          }
          if (
            !request.approvedUserId ||
            !request.approvedUser ||
            request.approvedUser.status !== "PENDING_AUTHORIZATION"
          ) {
            throw new AccountRequestRepositoryError(
              "No pending account is linked to this request. Return it for correction.",
              409,
            );
          }
          const userId = request.approvedUserId;
          const roleIsExclusive = (
            exclusiveRoleNames as readonly string[]
          ).includes(request.role.name);
          if (roleIsExclusive) {
            const conflict = await transaction.userRole.count({
              where: { roleId: request.roleId, userId: { not: userId } },
            });
            if (conflict > 0) {
              throw new AccountRequestRepositoryError(
                `The ${request.role.name} role is already assigned to an account.`,
                409,
              );
            }
          }

          if (roleRequiresPosition && request.positionId) {
            const activePfPresident = await transaction.user.findFirst({
              where: {
                status: "ACTIVE",
                roles: { some: { role: { name: "Peace Forum President" } } },
              },
              select: { id: true },
            });
            if (!activePfPresident) {
              throw new AccountRequestRepositoryError(
                "An active Peace Forum President account is required before activating University Vice President accounts.",
                409,
              );
            }
            const [position, existingHolder] = await Promise.all([
              transaction.universityVicePresidentPosition.findUnique({
                where: { id: request.positionId },
                select: { id: true, title: true, isActive: true, assignedUserId: true },
              }),
              transaction.universityVicePresidentPosition.findFirst({
                where: { assignedUserId: userId, id: { not: request.positionId } },
                select: { id: true },
              }),
            ]);
            if (!position || !position.isActive) {
              throw new AccountRequestRepositoryError(
                "The requested Vice President position is inactive or unavailable. Return it for correction.",
                409,
              );
            }
            if (position.assignedUserId && position.assignedUserId !== userId) {
              throw new AccountRequestRepositoryError(
                "This position is already assigned to another University Vice President account.",
                409,
              );
            }
            if (existingHolder) {
              throw new AccountRequestRepositoryError(
                "This account already holds another University Vice President position.",
                409,
              );
            }
          }

          await transaction.userRole.deleteMany({ where: { userId } });
          await transaction.userRole.create({
            data: {
              userId,
              roleId: request.roleId,
              ...(roleIsExclusive ? { exclusiveKey: request.roleId } : {}),
            },
          });
          await transaction.userCampus.deleteMany({ where: { userId } });
          if (request.campusId) {
            await transaction.userCampus.create({
              data: {
                userId,
                campusId: request.campusId,
                isPrimary: true,
              },
            });
          }
          await transaction.userOrganizationalUnit.deleteMany({ where: { userId } });
          if (request.organizationalUnitId) {
            await transaction.userOrganizationalUnit.create({
              data: {
                userId,
                organizationalUnitId: request.organizationalUnitId,
              },
            });
          }
          if (request.positionId && roleRequiresPosition) {
            await transaction.universityVicePresidentPosition.update({
              where: { id: request.positionId },
              data: { assignedUserId: userId },
            });
            await transaction.auditLog.create({
              data: {
                actorId: chairmanId,
                action: "POSITION_ASSIGNED",
                entityType: "UniversityVicePresidentPosition",
                entityId: request.positionId,
                detail: {
                  assignedUserId: userId,
                  assignedUsername: request.username,
                  requestId,
                  assignedDuring: "ACCOUNT_AUTHORIZATION_APPROVED",
                  reason,
                  timestamp: now.toISOString(),
                  creator: request.requesterId,
                  requester: request.requesterId,
                  approver: chairmanId,
                },
              },
            });
          }

          await transaction.user.update({
            where: { id: userId },
            data: { status: "ACTIVE", mustChangePassword: true },
          });
          await transaction.userSession.deleteMany({ where: { userId } });
          approvedUserId = userId;

          await transaction.auditLog.createMany({
            data: [
              {
                actorId: chairmanId,
                action: "USER_ROLE_CHANGED",
                entityType: "User",
                entityId: userId,
                detail: {
                  role: request.role.name,
                  newRole: request.role.name,
                  previousRoles: [],
                  previousRole: null,
                  reason,
                  timestamp: now.toISOString(),
                  creator: request.requesterId,
                  requester: request.requesterId,
                  approver: chairmanId,
                  requestId,
                },
              },
              {
                actorId: chairmanId,
                action: "USER_ACTIVATED",
                entityType: "User",
                entityId: userId,
                detail: {
                  status: "ACTIVE",
                  previousStatus: "PENDING_AUTHORIZATION",
                  newStatus: "ACTIVE",
                  reason,
                  timestamp: now.toISOString(),
                  creator: request.requesterId,
                  requester: request.requesterId,
                  approver: chairmanId,
                  requestId,
                },
              },
              {
                actorId: chairmanId,
                action: "USER_AUTHORIZED_ACTIVATED",
                entityType: "User",
                entityId: userId,
                detail: {
                  username: request.username,
                  role: request.role.name,
                  campusId: request.campusId,
                  organizationalUnitId: request.organizationalUnitId,
                  positionId: request.positionId,
                  previousStatus: "PENDING_AUTHORIZATION",
                  newStatus: "ACTIVE",
                  reason,
                  timestamp: now.toISOString(),
                  creator: request.requesterId,
                  requester: request.requesterId,
                  approver: chairmanId,
                  requestId,
                },
              },
            ],
          });
        } else if (decision === "REJECTED" && request.approvedUserId) {
          // Rejected accounts remain stored, inactive, with no roles/campus/VP.
          await transaction.user.update({
            where: { id: request.approvedUserId },
            data: { status: "REJECTED" },
          });
          await transaction.userSession.deleteMany({
            where: { userId: request.approvedUserId },
          });
          await transaction.auditLog.create({
            data: {
              actorId: chairmanId,
              action: "USER_REJECTED",
              entityType: "User",
              entityId: request.approvedUserId,
              detail: {
                username: request.username,
                previousStatus: "PENDING_AUTHORIZATION",
                newStatus: "REJECTED",
                reason,
                timestamp: now.toISOString(),
                creator: request.requesterId,
                requester: request.requesterId,
                approver: chairmanId,
                requestId,
              },
            },
          });
        } else if (decision === "RETURNED_FOR_CORRECTION" && request.approvedUserId) {
          await transaction.userSession.deleteMany({
            where: { userId: request.approvedUserId },
          });
        }

        const updatedRequest = await transaction.userAccountRequest.update({
          where: { id: requestId },
          data: {
            status: decision,
            decisionReason: reason,
            decidedAt: now,
            ...(decision === "APPROVED" || decision === "REJECTED"
              ? { passwordHash: null }
              : {}),
            ...(approvedUserId
              ? { approvedUser: { connect: { id: approvedUserId } } }
              : {}),
            decisions: {
              create: {
                actorId: chairmanId,
                action: decision,
                reason,
                previousStatus: request.status,
                newStatus: decision,
              },
            },
          },
          select: requestSelect,
        });

        const decisionId = updatedRequest.decisions.at(-1)?.id ?? now.toISOString();
        if (decision === "APPROVED") {
          const [universityPresidentId, activeChairmanId] = await Promise.all([
            getUniversityPresidentId(transaction),
            getChairmanId(transaction),
          ]);
          const recipientIds = new Set(
            (isUniversityVpRequest
              ? [universityPresidentId, request.requesterId]
              : [activeChairmanId, request.requesterId]
            ).filter((id): id is string => Boolean(id)),
          );
          const message = `The request for ${request.fullName} (${request.username}) as ${request.role.name} was approved. The account is active and requires a password change at first login.`;

          for (const recipientId of recipientIds) {
            await enqueueNotification(transaction, {
              dedupeKey: `account-request:${requestId}:approved:${recipientId}`,
              recipientId,
              title: "Account request approved",
              message,
            });
          }
        } else {
          const decisionTitle =
            decision === "REJECTED"
              ? "Account request rejected"
              : "Account request returned for correction";
          const decisionMessage = `The request for ${request.fullName} (${request.username}) was ${decision === "REJECTED" ? "rejected" : "returned for correction"}: ${reason}`;
          await enqueueNotification(transaction, {
            dedupeKey:
              decision === "REJECTED"
                ? `account-request:${requestId}:rejected:${request.requesterId}`
                : `account-request:${requestId}:returned:${decisionId}:${request.requesterId}`,
            recipientId: request.requesterId,
            title: decisionTitle,
            message: decisionMessage,
          });
        }

        await transaction.auditLog.create({
          data: {
            actorId: chairmanId,
            action: `ACCOUNT_REQUEST_${decision}`,
            entityType: "UserAccountRequest",
            entityId: requestId,
            detail: {
              username: request.username,
              role: request.role.name,
              campus: request.campus?.code ?? null,
              positionId: request.positionId,
              reason,
              approvedUserId,
              previousStatus: request.status,
              newStatus: decision,
              accountPreviousStatus: "PENDING_AUTHORIZATION",
              accountNewStatus:
                decision === "APPROVED"
                  ? "ACTIVE"
                  : decision === "REJECTED"
                    ? "REJECTED"
                    : "PENDING_AUTHORIZATION",
              timestamp: now.toISOString(),
              creator: request.requesterId,
              requester: request.requesterId,
              approver: chairmanId,
            },
          },
        });
        return updatedRequest;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch((error: unknown) => {
      if (isUniqueConstraintError(error)) {
        throw new AccountRequestRepositoryError(
          "This account request conflicts with an existing exclusive role or Vice President position.",
          409,
        );
      }
      throw error;
    });
  await processNotificationOutbox();
  return decisionResult;
}

async function getUniversityPresidentId(
  transaction: Prisma.TransactionClient,
): Promise<string | null | undefined> {
  const president = await transaction.user.findFirst({
    where: {
      status: "ACTIVE",
      roles: { some: { role: { name: "University President" } } },
    },
    select: { id: true },
  });
  return president?.id;
}

async function getChairmanId(
  transaction: Prisma.TransactionClient,
): Promise<string | null | undefined> {
  const chairman = await transaction.user.findFirst({
    where: {
      status: "ACTIVE",
      roles: { some: { role: { name: "President's Office Chairman" } } },
    },
    select: { id: true },
  });
  return chairman?.id;
}
