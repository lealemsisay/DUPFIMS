import { hashPassword } from "../../src/lib/password";
import { prisma } from "../prisma";
import {
  changeUserRole,
  changeUserStatus,
  createUserDelegation,
  getAssignableRole,
  getCampus,
  getOrganizationalUnit,
  getOrganizationalUnitByName,
  getUser,
  getUserAudit,
  getUserOptions,
  listUserDelegations,
  listUsers,
  renameUserRecord,
  resetUserPassword,
  updateUserRecord,
  revokeUserDelegation,
} from "./user-repository";
import type { delegationSchema } from "./delegation-validation";
import type {
  accountStatusSchema,
  roleAssignmentSchema,
  updateUserSchema,
  userExportQuerySchema,
  userListQuerySchema,
  resetPasswordSchema,
} from "./user-validation";
import type { z } from "zod";
import {
  allowedTargetRoleNamesForActor,
  creatorTargetRoleNames,
  managedRoleNamesFor,
  type AccountCreatorRole,
  type UserDirectoryRole,
  type UserManagerRole,
  organizationalUnitRoleNames,
  universityWideCampusRoleNames,
  visibleRoleNamesFor,
} from "./assignable-roles";
import { listPositions } from "./provisioning-service";

const organizationalUnitRoles = new Set<string>(organizationalUnitRoleNames);
const universityWideCampusRoles = new Set<string>(universityWideCampusRoleNames);

export class UserManagementError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "UserManagementError";
  }
}

type UpdateUserInput = z.infer<typeof updateUserSchema>;
type ListUsersInput = z.infer<typeof userListQuerySchema>;
type ExportUsersInput = z.infer<typeof userExportQuerySchema>;

async function validateAssignments(
  roleId: string,
  campusId: string | null,
  organizationalUnitId: string | null,
  actorRole: UserManagerRole,
  allowPresidentRole = false,
) {
  const role = await getAssignableRole(roleId);
  const allowedRoleNames = new Set<string>(managedRoleNamesFor(actorRole));
  if (
    !role ||
    !allowedRoleNames.has(role.name) ||
    (role.name === "Peace Forum President" && !allowPresidentRole)
  ) {
    throw new UserManagementError("The selected role cannot be assigned.", 400);
  }

  const requiresUnit = organizationalUnitRoles.has(role.name);
  if (universityWideCampusRoles.has(role.name) && campusId) {
    throw new UserManagementError(
      "This role serves all campuses and cannot be assigned to a single campus.",
      400,
    );
  }

  if (requiresUnit !== Boolean(organizationalUnitId)) {
    throw new UserManagementError(
      requiresUnit
        ? "Select the organizational unit that matches the assigned role."
        : "This role cannot be assigned to an organizational unit.",
      400,
    );
  }
  if (organizationalUnitId) {
    const unit = await getOrganizationalUnit(organizationalUnitId);
    if (!unit || unit.name !== role.name) {
      throw new UserManagementError(
        "The organizational unit does not match the selected role.",
        400,
      );
    }
  }

  if (requiresUnit && !campusId) {
    throw new UserManagementError(
      "A campus is required for organizational unit accounts.",
      400,
    );
  }
  if (campusId && !(await getCampus(campusId))) {
    throw new UserManagementError(
      "The selected campus does not exist or is inactive.",
      400,
    );
  }
  return role;
}

async function getMutableUser(
  userId: string,
  actorId: string,
  actorRole: UserManagerRole,
) {
  const user = await getUser(userId);
  if (!user) throw new UserManagementError("User account not found.", 404);
  if (user.status === "PENDING_AUTHORIZATION" || user.status === "REJECTED") {
    throw new UserManagementError(
      "This pending or rejected account can only be decided through account approvals.",
      403,
    );
  }
  const managedRoleNames = new Set<string>(managedRoleNamesFor(actorRole));
  if (
    user.id === actorId ||
    user.isProtectedAccount ||
    user.roles.some(
      ({ role }) =>
        role.name === "System Administrator" ||
        (actorRole === "University President" && role.name === "Peace Forum President") ||
        !managedRoleNames.has(role.name),
    )
  ) {
    throw new UserManagementError(
      "This account cannot be modified through user management.",
      403,
    );
  }
  return user;
}

async function getVisibleManagedUser(
  userId: string,
  actorRole: UserDirectoryRole,
) {
  const user = await getUser(userId);
  const visibleRoleNames = new Set<string>(
    visibleRoleNamesFor(actorRole),
  );
  if (!user) throw new UserManagementError("User account not found.", 404);
  if (
    user.roles.some(({ role }) => role.name === "System Administrator") &&
    actorRole !== "System Administrator"
  ) {
    throw new UserManagementError("User account not found.", 404);
  }
  if (user.status === "PENDING_AUTHORIZATION" || user.status === "REJECTED") {
    throw new UserManagementError(
      "This pending or rejected account is only visible in account approvals.",
      403,
    );
  }
  if (
    actorRole !== "System Administrator" &&
    user.roles.some(({ role }) => role.name === "System Administrator")
  ) {
    throw new UserManagementError("User account not found.", 404);
  }
  if (!user.roles.some(({ role }) => visibleRoleNames.has(role.name))) {
    throw new UserManagementError("User account not found.", 404);
  }
  return user;
}

export async function getManagementOptions(
  actorRole: UserManagerRole,
  actorId?: string,
) {
  const [roles, campuses, organizationalUnits] = await getUserOptions();
  const managedRoleNames = new Set<string>(managedRoleNamesFor(actorRole));
  let allowedTargetRoles: Set<string>;
  if (actorId) {
    const actor = await prisma.user.findUnique({
      where: { id: actorId },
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
    allowedTargetRoles = allowedTargetRoleNamesForActor(
      actor?.status === "ACTIVE"
        ? actor.roles.map(({ role }) => ({
            name: role.name,
            permissions: role.permissions.map(({ permission }) => permission.key),
          }))
        : [],
    );
  } else {
    allowedTargetRoles = new Set<string>(
      creatorTargetRoleNames[actorRole as AccountCreatorRole] ?? [],
    );
  }
  const options = {
    roles: roles
      .filter((role) =>
        actorRole === "System Administrator"
          ? true
          : role.name !== "System Administrator",
      )
      .map((role) => ({
        ...role,
        createAllowed: allowedTargetRoles.has(role.name),
        changeAllowed:
          managedRoleNames.has(role.name) &&
          role.name !== "Peace Forum President" &&
          role.name !== "System Administrator",
      })),
    campuses,
    organizationalUnits,
  };
  if (actorRole === "System Administrator" || allowedTargetRoles.has("University Vice President")) {
    return { ...options, positions: await listPositions() };
  }
  return options;
}

export async function searchUsers(
  actorRole: UserDirectoryRole,
  input: ListUsersInput,
) {
  const { page, pageSize, ...filters } = input;
  const { users, total } = await listUsers(
    actorRole,
    filters,
    page,
    pageSize,
  );
  return {
    users,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    },
  };
}

export const userExportHeaders = [
  "Username",
  "Full Name",
  "Email",
  "Phone Number",
  "Status",
  "Roles",
  "Campuses",
  "Organizational Units",
  "University Vice President Position",
  "Must Change Password",
  "Protected Account",
  "Last Login",
  "Created At",
  "Updated At",
];

function exportDate(value: Date | null) {
  return value ? value.toISOString() : "";
}

export async function exportUsers(
  actorRole: UserDirectoryRole,
  input: ExportUsersInput,
) {
  const filters = {
    search: input.search,
    roleId: input.roleId,
    campusId: input.campusId,
    status: input.status,
  };
  const { users } = await listUsers(actorRole, filters, 1, 5000);
  return users.map((user) => [
    user.username,
    user.fullName,
    user.email ?? "",
    user.phoneNumber ?? "",
    user.status,
    user.roles.map(({ role }) => role.name).join("; "),
    user.campuses.map(({ campus }) => campus.name).join("; "),
    user.organizationalUnits.map(({ organizationalUnit }) => organizationalUnit.name).join("; "),
    user.universityVicePresidentPosition?.title ?? "",
    user.mustChangePassword ? "Yes" : "No",
    user.isProtectedAccount ? "Yes" : "No",
    exportDate(user.lastLoginAt),
    exportDate(user.createdAt),
    exportDate(user.updatedAt),
  ]);
}

export async function requireUserDirectoryRole(
  roles: Array<{ name: string; permissions: string[] }>,
): Promise<UserDirectoryRole> {
  const role = roles.find(
    ({ name, permissions }) =>
      [
        "System Administrator",
        "Peace Forum President",
        "University President",
        "Peace Forum Vice President",
        "Secretary",
        "President's Office Chairman",
        "University Vice President",
      ].includes(name) && permissions.includes("users:read"),
  );
  if (!role) {
    throw new UserManagementError(
      "You are not authorized to view approved user accounts.",
      403,
    );
  }
  return role.name as UserDirectoryRole;
}

export async function getUserDetails(
  userId: string,
  actorRole: UserDirectoryRole,
) {
  return getVisibleManagedUser(userId, actorRole);
}

export async function editManagedUser(
  actorId: string,
  userId: string,
  actorRole: UserManagerRole,
  input: UpdateUserInput,
) {
  const user = await getMutableUser(userId, actorId, actorRole);
  const roleName = user.roles[0]?.role.name;
  if (!roleName) {
    throw new UserManagementError("The account has no assigned role.", 409);
  }
  if (universityWideCampusRoles.has(roleName) && input.campusId) {
    throw new UserManagementError(
      "This role serves all campuses and cannot be assigned to a single campus.",
      400,
    );
  }
  const requiresUnit = organizationalUnitRoles.has(roleName);
  if (requiresUnit !== Boolean(input.organizationalUnitId)) {
    throw new UserManagementError(
      requiresUnit
        ? "This account requires its matching organizational unit."
        : "This account cannot be assigned to an organizational unit.",
      400,
    );
  }
  if (input.organizationalUnitId) {
    const unit = await getOrganizationalUnit(input.organizationalUnitId);
    if (!unit || unit.name !== roleName) {
      throw new UserManagementError(
        "The organizational unit does not match the account role.",
        400,
      );
    }
  }
  if (requiresUnit && !input.campusId) {
    throw new UserManagementError(
      "A campus is required for organizational unit accounts.",
      400,
    );
  }
  if (input.campusId && !(await getCampus(input.campusId))) {
    throw new UserManagementError(
      "The selected campus does not exist or is inactive.",
      400,
    );
  }
  return updateUserRecord(actorId, userId, input);
}

export async function renameManagedUser(
  actorId: string,
  userId: string,
  actorRole: UserManagerRole,
  input: { username: string },
) {
  if (actorRole !== "System Administrator") {
    throw new UserManagementError(
      "Only the System Administrator can change usernames.",
      403,
    );
  }
  const user = await getUser(userId);
  if (!user) throw new UserManagementError("User account not found.", 404);
  if (user.status === "PENDING_AUTHORIZATION" || user.status === "REJECTED") {
    throw new UserManagementError(
      "This pending or rejected account can only be decided through account approvals.",
      403,
    );
  }
  return renameUserRecord(actorId, userId, input.username);
}

// Requirement 1: role changes are authorized at the route (University President
// or President's Office Chairman only). This applies the change without the
// ordinary user-management role restrictions, but still preserves exclusive
// roles, organizational-unit matching, protected accounts, and immutable audit.
export async function changeUserRoleAuthorized(
  actorId: string,
  userId: string,
  input: z.infer<typeof roleAssignmentSchema>,
) {
  const user = await getUser(userId);
  if (!user) throw new UserManagementError("User account not found.", 404);
  if (user.id === actorId) {
    throw new UserManagementError("You cannot change your own role.", 403);
  }
  if (user.isProtectedAccount) {
    throw new UserManagementError(
      "This account cannot be modified through user management.",
      403,
    );
  }
  if (user.status === "PENDING_AUTHORIZATION" || user.status === "REJECTED") {
    throw new UserManagementError(
      "This pending or rejected account can only be decided through account approvals.",
      403,
    );
  }
  if (user.roles.some(({ role }) => role.name === "System Administrator")) {
    throw new UserManagementError(
      "A System Administrator account role cannot be changed here.",
      403,
    );
  }
  if (user.roles.some(({ role }) => role.name === "Peace Forum President")) {
    throw new UserManagementError(
      "The Peace Forum President role cannot be changed through account administration.",
      403,
    );
  }
  const role = await getAssignableRole(input.roleId);
  if (
    !role ||
    role.name === "Peace Forum President" ||
    role.name === "System Administrator"
  ) {
    throw new UserManagementError("The selected role cannot be assigned.", 400);
  }
  const organizationalUnit = organizationalUnitRoles.has(role.name)
    ? await getOrganizationalUnitByName(role.name)
    : null;
  return changeUserRole(
    actorId,
    userId,
    role.id,
    role.name,
    organizationalUnit?.id ?? null,
    input.reason,
  );
}

export async function reassignManagedUser(
  actorId: string,
  userId: string,
  actorRole: UserManagerRole,
  input: z.infer<typeof roleAssignmentSchema>,
) {
  const user = await getMutableUser(userId, actorId, actorRole);
  if (user.roles.some(({ role }) => role.name === "Peace Forum President")) {
    throw new UserManagementError(
      "The Peace Forum President role cannot be changed through account administration.",
      403,
    );
  }
  const role = await getAssignableRole(input.roleId);
  const managedRoleNames = new Set<string>(managedRoleNamesFor(actorRole));
  if (
    !role ||
    !managedRoleNames.has(role.name) ||
    role.name === "Peace Forum President"
  ) {
    throw new UserManagementError("The selected role cannot be assigned.", 400);
  }
  const organizationalUnit = organizationalUnitRoles.has(role.name)
    ? await getOrganizationalUnitByName(role.name)
    : null;
  await validateAssignments(
    input.roleId,
    user.campuses[0]?.campus.id ?? null,
    organizationalUnit?.id ?? null,
    actorRole,
  );
  return changeUserRole(
    actorId,
    userId,
    role.id,
    role.name,
    organizationalUnit?.id ?? null,
    input.reason,
  );
}

export async function setManagedUserStatus(
  actorId: string,
  userId: string,
  actorRole: UserManagerRole,
  input: z.infer<typeof accountStatusSchema>,
) {
  await getMutableUser(userId, actorId, actorRole);
  return changeUserStatus(actorId, userId, input.status);
}

export async function resetManagedUserPassword(
  actorId: string,
  userId: string,
  actorRole: UserManagerRole,
  input: z.infer<typeof resetPasswordSchema>,
) {
  await getMutableUser(userId, actorId, actorRole);
  return resetUserPassword(actorId, userId, await hashPassword(input.password));
}

export async function getManagedUserAudit(
  userId: string,
  actorRole: UserManagerRole,
) {
  await getVisibleManagedUser(userId, actorRole);
  return getUserAudit(userId);
}

async function getRepresentativeAccount(
  userId: string,
  actorRole: UserManagerRole,
) {
  if (actorRole !== "Peace Forum President") {
    throw new UserManagementError(
      "Only the Peace Forum President may manage representative delegations.",
      403,
    );
  }
  const user = await getUser(userId);
  if (
    !user ||
    user.status === "PENDING_AUTHORIZATION" ||
    user.status === "REJECTED" ||
    !user.roles.some(
      ({ role }) => role.name === "President's Representative",
    )
  ) {
    throw new UserManagementError(
      "The selected account is not a President's Representative.",
      400,
    );
  }
  return user;
}

export async function getRepresentativeDelegations(
  userId: string,
  actorRole: UserManagerRole,
) {
  await getRepresentativeAccount(userId, actorRole);
  return listUserDelegations(userId);
}

export async function grantRepresentativeDelegation(
  actorId: string,
  actorRole: UserManagerRole,
  userId: string,
  input: z.infer<typeof delegationSchema>,
) {
  await getRepresentativeAccount(userId, actorRole);
  if (!(await getCampus(input.campusId))) {
    throw new UserManagementError(
      "The selected campus does not exist or is inactive.",
      400,
    );
  }
  return createUserDelegation(
    actorId,
    userId,
    input.campusId,
    input.startsAt,
    input.endsAt,
  );
}

export async function revokeRepresentativeDelegation(
  actorId: string,
  actorRole: UserManagerRole,
  userId: string,
  delegationId: string,
) {
  await getRepresentativeAccount(userId, actorRole);
  const revoked = await revokeUserDelegation(actorId, userId, delegationId);
  if (!revoked) {
    throw new UserManagementError(
      "The active delegation was not found.",
      404,
    );
  }
}

export async function requireUserManagerRole(
  roles: Array<{ name: string; permissions: string[] }>,
): Promise<UserManagerRole> {
  const role = roles.find(
    ({ name, permissions }) =>
      (name === "System Administrator" ||
        name === "Peace Forum President" ||
        name === "University President") &&
      permissions.includes("users:manage"),
  );
  if (!role) {
    throw new UserManagementError(
      "You are not authorized to manage these user accounts.",
      403,
    );
  }
  return role.name as UserManagerRole;
}
