import { hashPassword } from "../../src/lib/password";
import { prisma } from "../prisma";
import {
  createAccountRequest,
  decideAccountRequest,
  getAccountRequest,
  listAccountRequests,
  updateReturnedAccountRequest,
  type AccountRequestInput,
} from "./account-request-repository";
import {
  accountRequestInputSchema,
  type accountRequestDecisionSchema,
  type accountRequestListSchema,
} from "./account-request-validation";
import {
  allowedTargetRoleNamesForActor,
  creatorTargetRoleNames,
  organizationalUnitRoleNames,
  universityWideCampusRoleNames,
  type AccountCreatorRole,
} from "./assignable-roles";
import type { z } from "zod";

type AccountRequestRole = AccountCreatorRole;

type RequestActorRole = {
  name: string;
  permissions: string[];
};

export class AccountRequestServiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AccountRequestServiceError";
  }
}

/**
 * Loads the actor from PostgreSQL and derives their account-request role and
 * allowed target roles. Routes use this so role names are never taken from the
 * request body.
 */
export async function resolveAccountRequestActor(userId: string) {
  const roles = await loadActorRoles(userId);
  if (!roles) {
    throw new AccountRequestServiceError("Authentication is required.", 401);
  }
  return getAccountRequestActor(roles);
}

export type ApproverScope = "UNIVERSITY_VICE_PRESIDENT" | "PEACE_FORUM" | null;

export function getAccountRequestActor(roles: RequestActorRole[]) {
  const allowedTargetRoles = allowedTargetRoleNamesForActor(roles);
  const creatorRole = roles.find(
    ({ name, permissions }) =>
      Object.hasOwn(creatorTargetRoleNames, name) &&
      permissions.includes("users:request"),
  );
  const isChairman = roles.some(
    ({ name, permissions }) =>
      name === "President's Office Chairman" &&
      permissions.includes("users:approve"),
  );
  const isUniversityPresident = roles.some(
    ({ name, permissions }) =>
      name === "University President" &&
      permissions.includes("users:approve"),
  );
  const approverScope: ApproverScope = isUniversityPresident
    ? "UNIVERSITY_VICE_PRESIDENT"
    : isChairman
      ? "PEACE_FORUM"
      : null;
  if ((!creatorRole || allowedTargetRoles.size === 0) && !approverScope) {
    throw new AccountRequestServiceError(
      "You are not authorized to submit or review account requests.",
      403,
    );
  }
  return {
    role: (isUniversityPresident
      ? "University President"
      : isChairman
        ? "President's Office Chairman"
        : creatorRole?.name) as AccountRequestRole,
    canApprove: Boolean(approverScope),
    approverScope,
    canRequest: Boolean(creatorRole && allowedTargetRoles.size > 0),
    allowedTargetRoles,
  };
}

/**
 * Loads the actor's real role and permission set from PostgreSQL. Caller-supplied
 * role names are never trusted for authorization.
 */
async function loadActorRoles(userId: string): Promise<RequestActorRole[] | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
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
  if (!user || user.status !== "ACTIVE") return null;
  return user.roles.map(({ role }) => ({
    name: role.name,
    permissions: role.permissions.map(({ permission }) => permission.key),
  }));
}

async function requireAccountCreator(userId: string, targetRoleId?: string) {
  const roles = await loadActorRoles(userId);
  if (!roles) {
    throw new AccountRequestServiceError(
      "Only authorized account creators can submit account requests.",
      403,
    );
  }
  const allowedTargetRoles = allowedTargetRoleNamesForActor(roles);
  if (allowedTargetRoles.size === 0) {
    throw new AccountRequestServiceError(
      "Only authorized account creators can submit account requests.",
      403,
    );
  }
  if (targetRoleId) {
    const targetRole = await prisma.role.findUnique({
      where: { id: targetRoleId },
      select: { name: true },
    });
    if (!targetRole || !allowedTargetRoles.has(targetRole.name)) {
      throw new AccountRequestServiceError(
        "Your role is not authorized to create pending accounts for the selected role.",
        403,
      );
    }
  }
  return allowedTargetRoles;
}

async function requireAccountApprover(
  userId: string,
  requestId?: string,
) {
  const roles = await loadActorRoles(userId);
  const isChairman =
    roles?.some(
      ({ name, permissions }) =>
        name === "President's Office Chairman" &&
        permissions.includes("users:approve"),
    ) ?? false;
  const isUniversityPresident =
    roles?.some(
      ({ name, permissions }) =>
        name === "University President" &&
        permissions.includes("users:approve"),
    ) ?? false;
  if (!isChairman && !isUniversityPresident) {
    throw new AccountRequestServiceError(
      "Only the President's Office Chairman or University President can decide account requests.",
      403,
    );
  }
  if (requestId) {
    const request = await prisma.userAccountRequest.findUnique({
      where: { id: requestId },
      select: { role: { select: { name: true } } },
    });
    if (request) {
      const isUvpRequest = request.role.name === "University Vice President";
      if (isUvpRequest && !isUniversityPresident) {
        throw new AccountRequestServiceError(
          "Only the University President can decide University Vice President account requests.",
          403,
        );
      }
      if (!isUvpRequest && !isChairman) {
        throw new AccountRequestServiceError(
          "Only the President's Office Chairman can decide Peace Forum and staff account requests.",
          403,
        );
      }
    }
  }
}

async function validateInput(
  input: AccountRequestInput,
  allowedTargetRoles: Set<string>,
) {
  const role = await prisma.role.findUnique({
    where: { id: input.roleId },
    select: { id: true, name: true },
  });
  if (!role || role.name === "System Administrator") {
    throw new AccountRequestServiceError(
      "The selected role cannot be requested.",
      400,
    );
  }
  if (!allowedTargetRoles.has(role.name)) {
    throw new AccountRequestServiceError(
      "Your role is not authorized to request accounts for the selected role.",
      403,
    );
  }

  const requiresUnit = (organizationalUnitRoleNames as readonly string[]).includes(
    role.name,
  );
  if (requiresUnit !== Boolean(input.organizationalUnitId)) {
    throw new AccountRequestServiceError(
      requiresUnit
        ? "Select the organizational unit that matches the requested role."
        : "This role cannot be assigned to an organizational unit.",
      400,
    );
  }
  if (input.organizationalUnitId) {
    const unit = await prisma.organizationalUnit.findUnique({
      where: { id: input.organizationalUnitId },
      select: { name: true },
    });
    if (!unit || unit.name !== role.name) {
      throw new AccountRequestServiceError(
        "The organizational unit does not match the requested role.",
        400,
      );
    }
  }
  if (
    (universityWideCampusRoleNames as readonly string[]).includes(role.name) &&
    input.campusId
  ) {
    throw new AccountRequestServiceError(
      "This role serves all campuses and cannot be assigned to a single campus.",
      400,
    );
  }
  if (requiresUnit && !input.campusId) {
    throw new AccountRequestServiceError(
      "A campus is required for organizational unit account requests.",
      400,
    );
  }
  if (
    input.campusId &&
    !(await prisma.campus.findFirst({
      where: { id: input.campusId, isActive: true },
      select: { id: true },
    }))
  ) {
    throw new AccountRequestServiceError(
      "The selected campus does not exist or is inactive.",
      400,
    );
  }

  const requiresPosition = role.name === "University Vice President";
  const positionId = input.positionId ?? null;
  if (requiresPosition !== Boolean(positionId)) {
    throw new AccountRequestServiceError(
      requiresPosition
        ? "Select one of the five configured University Vice President positions for this account."
        : "A University Vice President position cannot be selected for this role.",
      400,
    );
  }
  if (requiresPosition && positionId) {
    const president = await prisma.user.findFirst({
      where: {
        status: "ACTIVE",
        roles: { some: { role: { name: "Peace Forum President" } } },
      },
      select: { id: true },
    });
    if (!president) {
      throw new AccountRequestServiceError(
        "Provision the Peace Forum President account before creating University Vice President accounts.",
        409,
      );
    }
    const position = await prisma.universityVicePresidentPosition.findUnique({
      where: { id: positionId },
      select: { id: true, isActive: true, assignedUserId: true },
    });
    if (!position) {
      throw new AccountRequestServiceError(
        "University Vice President position not found.",
        404,
      );
    }
    if (!position.isActive) {
      throw new AccountRequestServiceError(
        "Deactivated positions cannot be assigned. Activate the position first.",
        409,
      );
    }
    if (position.assignedUserId) {
      throw new AccountRequestServiceError(
        "This position is already assigned to another University Vice President account.",
        409,
      );
    }
  }
}

async function toRepositoryInput(
  input: z.input<typeof accountRequestInputSchema>,
  allowedTargetRoles: Set<string>,
) {
  const parsed = accountRequestInputSchema.parse(input);
  const { password, ...details } = parsed;
  await validateInput(parsed, allowedTargetRoles);
  return {
    ...details,
    passwordHash: await hashPassword(password),
  };
}

export async function getRequestFormOptions(actorId?: string) {
  let allowedNames: string[] | null = null;
  if (actorId) {
    const actor = await resolveAccountRequestActor(actorId);
    allowedNames = [...actor.allowedTargetRoles];
  }
  const canRequestVicePresident =
    allowedNames?.includes("University Vice President") ?? false;

  const [roles, campuses, organizationalUnits, positions] = await Promise.all([
    prisma.role.findMany({
      where: {
        name: allowedNames
          ? { in: allowedNames }
          : {
              notIn: [
                "System Administrator",
                "Peace Forum President",
                "University President",
                "University Vice President",
                "President's Office Chairman",
                "President's Office Staff",
              ],
            },
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.campus.findMany({
      where: { isActive: true },
      select: { id: true, name: true, code: true },
      orderBy: { name: "asc" },
    }),
    prisma.organizationalUnit.findMany({
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    canRequestVicePresident
      ? prisma.universityVicePresidentPosition.findMany({
          where: { isActive: true, assignedUserId: null },
          select: { id: true, positionNumber: true, title: true },
          orderBy: { positionNumber: "asc" },
        })
      : Promise.resolve([]),
  ]);
  return { roles, campuses, organizationalUnits, positions };
}

export async function submitAccountRequest(
  requesterId: string,
  _role: AccountRequestRole,
  input: z.input<typeof accountRequestInputSchema>,
) {
  // The declared role is ignored for authorization; the database is the source
  // of truth. Unauthorized creators and forged role labels are rejected.
  const allowedTargetRoles = await requireAccountCreator(requesterId);
  const normalized = await toRepositoryInput(input, allowedTargetRoles);
  return createAccountRequest(requesterId, normalized);
}

export async function listRequestsForActor(
  actorId: string,
  canApprove: boolean,
  input: z.infer<typeof accountRequestListSchema>,
  approverScope?: ApproverScope,
) {
  const resolvedScope =
    approverScope !== undefined
      ? approverScope
      : canApprove
        ? (await resolveAccountRequestActor(actorId)).approverScope
        : null;
  return listAccountRequests({
    ...(canApprove ? {} : { requesterId: actorId }),
    ...(resolvedScope ? { approverScope: resolvedScope, requesterId: actorId } : {}),
    ...(input.status ? { status: input.status } : {}),
  });
}

export async function getRequestForActor(
  requestId: string,
  actorId: string,
  canApprove: boolean,
  approverScope?: ApproverScope,
) {
  const request = await getAccountRequest(requestId);
  if (!request) {
    throw new AccountRequestServiceError("Account request not found.", 404);
  }
  if (!canApprove) {
    if (request.requester.id !== actorId) {
      throw new AccountRequestServiceError("Account request not found.", 404);
    }
    return request;
  }
  const resolvedScope =
    approverScope !== undefined
      ? approverScope
      : (await resolveAccountRequestActor(actorId)).approverScope;
  const isUvp = request.role.name === "University Vice President";
  const inScope =
    resolvedScope === "UNIVERSITY_VICE_PRESIDENT"
      ? isUvp || request.requester.id === actorId
      : resolvedScope === "PEACE_FORUM"
        ? !isUvp || request.requester.id === actorId
        : request.requester.id === actorId;
  if (!inScope) {
    throw new AccountRequestServiceError("Account request not found.", 404);
  }
  return request;
}

export async function decideRequest(
  requestId: string,
  actorId: string,
  _canApprove: boolean,
  input: z.infer<typeof accountRequestDecisionSchema>,
) {
  // Split authority enforcement: University President decides University Vice
  // President requests; President's Office Chairman decides Peace Forum and
  // non-UVP requests. Never trust caller-supplied canApprove flags.
  await requireAccountApprover(actorId, requestId);
  return decideAccountRequest(requestId, actorId, input.decision, input.reason);
}

export async function resubmitAccountRequest(
  requestId: string,
  requesterId: string,
  _role: AccountRequestRole,
  input: z.input<typeof accountRequestInputSchema>,
) {
  const allowedTargetRoles = await requireAccountCreator(requesterId);
  const normalized = await toRepositoryInput(input, allowedTargetRoles);
  return updateReturnedAccountRequest(requestId, requesterId, normalized);
}

