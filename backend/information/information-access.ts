import type { Prisma } from "@prisma/client";
import {
  canAccessCampus,
  getStudentActor,
  type StudentActor,
} from "../students/student-access";
import { pfExecutiveRoleNames } from "../messaging/messaging-service";
import { InformationModuleError } from "./information-errors";

export type InformationActor = StudentActor;

export const getInformationActor = getStudentActor;

const pfWorkspaceRoleSet = new Set<string>(pfExecutiveRoleNames);
const leadershipViewerRoles = new Set<string>([
  "University President",
  "University Vice President",
  "President's Office Chairman",
]);

export function isPeaceForumMember(actor: InformationActor) {
  return [...actor.roles].some((role) => pfWorkspaceRoleSet.has(role));
}

export function isUniversityLeadershipViewer(actor: InformationActor) {
  return !isPeaceForumMember(actor) && [...actor.roles].some((role) => leadershipViewerRoles.has(role));
}

export function isReviewer(actor: InformationActor) {
  return isPeaceForumMember(actor) && actor.permissions.has("information:review");
}

export function requireInformationAccess(actor: InformationActor) {
  if (actor.roles.has("System Administrator") || actor.roles.has("President's Office Staff")) {
    throw new InformationModuleError(
      "You are not authorized to access the Information Flow workspace.",
      403,
      "INFORMATION_PERMISSION_DENIED",
    );
  }
  const hasPermission =
    actor.permissions.has("information:read") ||
    actor.permissions.has("information:submit") ||
    actor.permissions.has("information:review") ||
    actor.permissions.has("information:forward");
  if (!hasPermission || (!isPeaceForumMember(actor) && !isUniversityLeadershipViewer(actor))) {
    throw new InformationModuleError(
      "You are not authorized to perform this information operation.",
      403,
      "INFORMATION_PERMISSION_DENIED",
    );
  }
}

export function requireInformationPermission(
  actor: InformationActor,
  permission: "information:read" | "information:submit" | "information:review" | "information:forward",
) {
  requireInformationAccess(actor);
  if (!actor.permissions.has(permission)) {
    throw new InformationModuleError(
      "You are not authorized to perform this information operation.",
      403,
      "INFORMATION_PERMISSION_DENIED",
    );
  }
}

export function visibilityFilter(
  actor: InformationActor,
): Prisma.InformationSubmissionWhereInput {
  if (actor.roles.has("System Administrator") || actor.roles.has("President's Office Staff")) {
    return { id: "__forbidden__" };
  }
  if (isReviewer(actor) || isPeaceForumMember(actor)) {
    return {};
  }
  if (actor.roles.has("University President")) {
    return { forwardedAt: { not: null } };
  }
  if (actor.roles.has("President's Office Chairman")) {
    return {
      forwardedAt: { not: null },
      OR: [{ presidentApprovedAt: null }, { distributedToUserIds: { has: actor.id } }],
    };
  }
  if (actor.roles.has("University Vice President")) {
    return {
      forwardedAt: { not: null },
      presidentApprovedAt: { not: null },
      distributedToUserIds: { has: actor.id },
    };
  }
  return { id: "__forbidden__" };
}

export function canSubmitToCampus(actor: InformationActor, campusId: string) {
  return isReviewer(actor) || canAccessCampus(actor, campusId);
}