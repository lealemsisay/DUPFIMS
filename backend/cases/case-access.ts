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

export function canCaseActorAccessCampus(actor: CaseActor, campusId: string) {
  return canAccessCampus(actor, campusId);
}
