import type { Prisma } from "@prisma/client";
import {
  canAccessCampus,
  getStudentActor,
  type StudentActor,
} from "../students/student-access";
import { InformationModuleError } from "./information-errors";

export type InformationActor = StudentActor;

export const getInformationActor = getStudentActor;

export function requireInformationPermission(
  actor: InformationActor,
  permission: "information:read" | "information:submit" | "information:review",
) {
  if (!actor.permissions.has(permission)) {
    throw new InformationModuleError(
      "You are not authorized to perform this information operation.",
      403,
      "INFORMATION_PERMISSION_DENIED",
    );
  }
}

export function isReviewer(actor: InformationActor) {
  return actor.permissions.has("information:review");
}

// Reviewers see every submission; everyone else sees only their own.
export function visibilityFilter(
  actor: InformationActor,
): Prisma.InformationSubmissionWhereInput {
  return isReviewer(actor) ? {} : { createdById: actor.id };
}

export function canSubmitToCampus(actor: InformationActor, campusId: string) {
  return isReviewer(actor) || canAccessCampus(actor, campusId);
}