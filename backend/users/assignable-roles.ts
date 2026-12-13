export const systemAdministratorManagedRoleNames = [
  "Peace Forum President",
  "Peace Forum Vice President",
  "Secretary",
  "University President",
  "University Vice President",
  "President's Office Chairman",
  "President's Office Staff",
] as const;

export const peaceForumPresidentManagedRoleNames = [
  "President's Representative",
  "Peace Values Education",
  "Women Affairs",
  "Media and Communication",
  "Rapid Response and Early Warning",
  "Command Post",
  "Campus Police",
] as const;

export const organizationalUnitRoleNames = [
  "Peace Values Education",
  "Women Affairs",
  "Media and Communication",
  "Rapid Response and Early Warning",
  "Command Post",
  "Campus Police",
] as const;

export const exclusiveRoleNames = [
  "Peace Forum President",
  "Secretary",
  "President's Representative",
  "University President",
  "President's Office Chairman",
] as const;

// Initial institutional leadership accounts the System Administrator provisions
// directly. These are controlled provisioning operations, not ordinary account
// requests. University Vice President accounts are not exclusive at the role
// level: each of the five configured positions is assigned to at most one
// account.
export const systemAdministratorProvisionableRoleNames = [
  "Peace Forum President",
  "University President",
  "University Vice President",
  "President's Office Chairman",
  "President's Office Staff",
] as const;

export const universityLeadershipRoleNames = [
  "University President",
  "University Vice President",
  "President's Office Chairman",
  "President's Office Staff",
] as const;

export const universityWideCampusRoleNames = [
  "Peace Forum President",
  "Peace Forum Vice President",
  "University President",
  "University Vice President",
  "President's Office Chairman",
] as const;

export const peaceForumAccountRoleNames = [
  "Peace Forum President",
  "Peace Forum Vice President",
  "Secretary",
  "President's Representative",
  ...organizationalUnitRoleNames,
] as const;

export const peaceForumExecutiveRequestRoleNames = [
  "Peace Forum Vice President",
  "Secretary",
  "President's Representative",
  ...organizationalUnitRoleNames,
] as const;

export const creatorTargetRoleNames = {
  "System Administrator": systemAdministratorProvisionableRoleNames,
  "Peace Forum President": peaceForumExecutiveRequestRoleNames,
} as const;

export type AccountCreatorRole = keyof typeof creatorTargetRoleNames;

// Split approval authority:
// - President's Office Chairman approves Peace Forum Vice President, Secretary,
//   President's Representative, and all Peace Forum executive member accounts.
// - University President approves University Vice President and university
//   leadership accounts provisioned by System Administrator.
export const presidentsOfficeApprovableRoleNames = [
  ...peaceForumExecutiveRequestRoleNames,
] as const;

export const universityPresidentApprovableRoleNames = [
  ...systemAdministratorProvisionableRoleNames,
] as const;

export const approverTargetRoleNames = {
  "President's Office Chairman": presidentsOfficeApprovableRoleNames,
  "University President": universityPresidentApprovableRoleNames,
} as const;

export type AccountApproverRole = keyof typeof approverTargetRoleNames;

export function approverRoleNameForTargetRole(
  roleName: string,
): AccountApproverRole | null {
  if (
    (presidentsOfficeApprovableRoleNames as readonly string[]).includes(
      roleName,
    )
  ) {
    return "President's Office Chairman";
  }
  if (
    (universityPresidentApprovableRoleNames as readonly string[]).includes(
      roleName,
    )
  ) {
    return "University President";
  }
  return null;
}

export function approvableTargetRoleNamesForActor(
  roles: Array<{ name: string; permissions: string[] }>,
) {
  const allowed = new Set<string>();
  for (const { name, permissions } of roles) {
    if (!permissions.includes("users:approve")) continue;
    const targets = approverTargetRoleNames[name as AccountApproverRole];
    if (!targets) continue;
    for (const target of targets) {
      allowed.add(target);
    }
  }
  return allowed;
}

export function allowedTargetRoleNamesForActor(
  roles: Array<{ name: string; permissions: string[] }>,
) {
  const allowed = new Set<string>();
  for (const { name, permissions } of roles) {
    if (!permissions.includes("users:request")) continue;
    const targets = creatorTargetRoleNames[name as AccountCreatorRole];
    if (!targets) continue;
    for (const target of targets) {
      allowed.add(target);
    }
  }
  return allowed;
}

export const nonAdminAccountRoleNames = [
  ...peaceForumAccountRoleNames,
  "University President",
  "University Vice President",
  "President's Office Chairman",
  "President's Office Staff",
] as const;

export const universityPresidentManagedRoleNames = [
  ...peaceForumAccountRoleNames,
  "University Vice President",
  "President's Office Chairman",
  "President's Office Staff",
] as const;

export const allAccountRoleNames = [
  ...nonAdminAccountRoleNames,
  "System Administrator",
] as const;

export type UserManagerRole =
  | "System Administrator"
  | "Peace Forum President"
  | "University President";
export type UserDirectoryRole =
  | UserManagerRole
  | "Peace Forum Vice President"
  | "Secretary"
  | "President's Office Chairman"
  | "University Vice President";

export function managedRoleNamesFor(actorRole: UserManagerRole) {
  if (actorRole === "System Administrator") {
    return systemAdministratorManagedRoleNames;
  }
  if (actorRole === "University President") {
    return universityPresidentManagedRoleNames;
  }
  return peaceForumPresidentManagedRoleNames;
}

export function visibleRoleNamesFor(actorRole: UserDirectoryRole) {
  if (actorRole === "System Administrator") {
    return allAccountRoleNames;
  }
  if (
    actorRole === "University President" ||
    actorRole === "President's Office Chairman"
  ) {
    return nonAdminAccountRoleNames;
  }
  return peaceForumAccountRoleNames;
}
