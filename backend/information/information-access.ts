import type { Prisma } from "@prisma/client";
import {
  canAccessCampus,
  getStudentActor,
  type StudentActor,
} from "../students/student-access";
import { InformationModuleError } from "./information-errors";

export type InformationActor = StudentActor;

export const getInformationActor = getStudentActor;

export const PEACE_FORUM_INFORMATION_ROLES = new Set([
  "Peace Forum President",
  "Peace Forum Vice President",
  "Secretary",
  "President's Representative",
  "Peace Values Education",
  "Women Affairs",
  "Media and Communication",
  "Rapid Response and Early Warning",
  "Command Post",
  "Campus Police",
]);

export const UNIVERSITY_LEADERSHIP_INFORMATION_ROLES = new Set([
  "University President",
  "University Vice President",
  "President's Office Chairman",
]);

export function isPeaceForumMember(actor: InformationActor) {
  return [...actor.roles].some((role) => PEACE_FORUM_INFORMATION_ROLES.has(role));
}

export function isUniversityPresident(actor: InformationActor) {
  return actor.roles.has("University President");
}

export function isUniversityLeadership(actor: InformationActor) {
  return (
    !isPeaceForumMember(actor) &&
    [...actor.roles].some((role) => UNIVERSITY_LEADERSHIP_INFORMATION_ROLES.has(role))
  );
}

export function isReviewer(actor: InformationActor) {
  return (
    isPeaceForumMember(actor) && actor.permissions.has("information:review")
  );
}

export function canForwardInformation(actor: InformationActor) {
  return (
    actor.roles.has("Peace Forum President") &&
    actor.permissions.has("information:forward")
  );
}

export function canUniversityApproveInformation(actor: InformationActor) {
  return (
    actor.roles.has("University President") &&
    actor.permissions.has("information:forwarded:read")
  );
}

export function requireInformationPermission(
  actor: InformationActor,
  permission:
    | "information:read"
    | "information:submit"
    | "information:review"
    | "information:forward"
    | "information:forwarded:read",
) {
  if (!actor.permissions.has(permission)) {
    throw new InformationModuleError(
      "You are not authorized to perform this information operation.",
      403,
      "INFORMATION_PERMISSION_DENIED",
    );
  }
}

export function requireInformationAccess(actor: InformationActor) {
  if (
    isPeaceForumMember(actor) &&
    (actor.permissions.has("information:read") ||
      actor.permissions.has("information:submit") ||
      actor.permissions.has("information:review"))
  ) {
    return;
  }
  if (
    isUniversityLeadership(actor) &&
    actor.permissions.has("information:forwarded:read")
  ) {
    return;
  }
  throw new InformationModuleError(
    "You are not authorized to access Information Flow.",
    403,
    "INFORMATION_PERMISSION_DENIED",
  );
}

// Information Flow is a Peace Forum workspace:
// - Peace Forum members see internal Peace Forum submissions.
// - University President sees ONLY submissions formally forwarded by the Peace
//   Forum President.
// - University Vice Presidents and President's Office Chairman see ONLY
//   forwarded submissions after University President approval/distribution.
// - System Administrator and President's Office Staff are denied access.
export function visibilityFilter(
  actor: InformationActor,
): Prisma.InformationSubmissionWhereInput {
  if (isPeaceForumMember(actor)) {
    if (
      actor.permissions.has("information:read") ||
      actor.permissions.has("information:review")
    ) {
      return {};
    }
    return { createdById: actor.id };
  }
  if (
    isUniversityPresident(actor) &&
    actor.permissions.has("information:forwarded:read")
  ) {
    return { forwardedToLeadership: true };
  }
  if (
    isUniversityLeadership(actor) &&
    actor.permissions.has("information:forwarded:read")
  ) {
    return {
      forwardedToLeadership: true,
      presidentApprovedAt: { not: null },
    };
  }
  throw new InformationModuleError(
    "You are not authorized to access Information Flow.",
    403,
    "INFORMATION_PERMISSION_DENIED",
  );
}

export function canSubmitToCampus(actor: InformationActor, campusId: string) {
  return (
    isPeaceForumMember(actor) &&
    (isReviewer(actor) || canAccessCampus(actor, campusId))
  );
}