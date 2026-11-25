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
  "Peace Forum Vice President",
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

export const allAccountRoleNames = [
  ...peaceForumAccountRoleNames,
  "University President",
  "University Vice President",
  "President's Office Chairman",
  "President's Office Staff",
  "System Administrator",
] as const;

export type UserManagerRole = "System Administrator" | "Peace Forum President";
export type UserDirectoryRole =
  | UserManagerRole
  | "Peace Forum Vice President"
  | "Secretary";

export function managedRoleNamesFor(actorRole: UserManagerRole) {
  return actorRole === "System Administrator"
    ? systemAdministratorManagedRoleNames
    : peaceForumPresidentManagedRoleNames;
}

export function visibleRoleNamesFor(actorRole: UserDirectoryRole) {
  if (actorRole === "System Administrator") return allAccountRoleNames;
  return peaceForumAccountRoleNames;
}
