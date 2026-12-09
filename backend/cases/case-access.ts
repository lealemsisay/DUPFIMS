import {
  canAccessCampus,
  campusScopeFilter,
  getStudentActor,
  type StudentActor,
} from "../students/student-access";
import { CaseModuleError } from "./case-errors";

export type CaseActor = StudentActor;

export async function getCaseActor(userId: string) {
  return getStudentActor(userId);
}

export function requireCasePermission(
  actor: CaseActor,
  permission: "case:read" | "case:manage",
) {
  if (!actor.permissions.has(permission)) {
    throw new CaseModuleError(
      "You are not authorized to perform this disciplinary case operation.",
      403,
      "CASE_PERMISSION_DENIED",
    );
  }
}

export function caseCampusScopeFilter(actor: CaseActor) {
  return campusScopeFilter(actor);
}

/**
 * Authorized Peace Forum users share disciplinary-case visibility across the
 * university. Campus scope still governs registration/management and every
 * module outside the Peace Forum roles.
 */
export const peaceForumCaseReadRoleNames = [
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
] as const;

export function hasPeaceForumCaseVisibility(actor: CaseActor) {
  return actor.roles.size > 0 &&
    [...peaceForumCaseReadRoleNames].some((role) => actor.roles.has(role));
}

export function caseReadCampusFilter(actor: CaseActor) {
  return hasPeaceForumCaseVisibility(actor) ? {} : campusScopeFilter(actor);
}

export function canCaseActorAccessCampus(actor: CaseActor, campusId: string) {
  return canAccessCampus(actor, campusId);
}
