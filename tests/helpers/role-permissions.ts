/**
 * Independent Phase 2 authorization oracle.
 *
 * These expectations are deliberately declared outside the backend so that a
 * change in either the seed or an authorization check is flagged by tests.
 */
export type RoleName =
  | "System Administrator"
  | "University President"
  | "University Vice President"
  | "President's Office Chairman"
  | "President's Office Staff"
  | "Peace Forum President"
  | "Peace Forum Vice President"
  | "Secretary"
  | "President's Representative"
  | "Peace Values Education"
  | "Women Affairs"
  | "Media and Communication"
  | "Rapid Response and Early Warning"
  | "Command Post"
  | "Campus Police";

export const expectedRolePermissions: Record<RoleName, string[]> = {
  "Peace Forum President": [
    "dashboard:read", "users:manage", "users:read", "users:request", "student:read",
    "student:manage", "student:import", "settings:manage", "customfields:manage",
    "case:read", "case:manage", "information:read", "information:submit",
    "information:manage", "information:review", "information:forward", "notifications:read",
    "messages:read", "messages:send", "messages:broadcast", "messages:approve", "reports:read",
    "reports:manage", "delegations:manage", "audit:read",
  ],
  "Peace Forum Vice President": [
    "dashboard:read", "users:read", "student:read", "student:manage", "student:import",
    "case:read", "case:manage", "information:read", "notifications:read",
    "messages:read", "messages:send", "messages:broadcast:approval", "reports:manage",
  ],
  Secretary: [
    "dashboard:read", "users:read", "student:read", "student:manage",
    "case:read", "case:manage", "information:read", "information:submit",
    "notifications:read", "messages:read", "messages:send", "reports:read",
    "reports:manage",
  ],
  "President's Representative": [
    "dashboard:read", "student:read", "case:read", "case:manage", "information:read",
    "notifications:read", "messages:read", "messages:send",
  ],
  "Peace Values Education": [
    "case:read", "case:manage", "dashboard:read", "student:read", "information:read",
    "information:submit", "notifications:read", "messages:read", "messages:send",
  ],
  "Women Affairs": [
    "case:read", "case:manage", "dashboard:read", "student:read", "information:read",
    "information:submit", "notifications:read", "messages:read", "messages:send",
  ],
  "Media and Communication": [
    "case:read", "case:manage", "dashboard:read", "student:read", "information:read",
    "information:submit", "notifications:read", "messages:read", "messages:send",
  ],
  "Rapid Response and Early Warning": [
    "case:read", "case:manage", "dashboard:read", "student:read", "information:read",
    "information:submit", "information:manage", "notifications:read",
    "messages:read", "messages:send",
  ],
  "Command Post": [
    "case:read", "case:manage", "dashboard:read", "student:read", "information:read",
    "information:submit", "notifications:read", "messages:read", "messages:send",
  ],
  "Campus Police": [
    "case:read", "case:manage", "dashboard:read", "student:read", "information:read",
    "information:submit", "notifications:read", "messages:read", "messages:send",
  ],
  "University President": [
    "dashboard:read", "users:read", "users:manage", "users:approve", "campuses:manage",
    "student:read", "student:import", "information:forwarded:read",
    "notifications:read", "messages:read", "messages:send", "messages:broadcast",
    "reports:read", "audit:read", "profile:contact:read", "case:forwarded:read",
  ],
  "University Vice President": [
    "dashboard:read", "information:forwarded:read", "notifications:read", "messages:read",
    "messages:send", "messages:broadcast", "reports:read", "reports:manage",
    "audit:read", "users:read", "case:forwarded:read",
  ],
  "President's Office Chairman": [
    "dashboard:read", "information:forwarded:read", "notifications:read", "messages:read",
    "messages:send", "messages:broadcast", "reports:read", "reports:manage",
    "users:read", "users:approve", "audit:read",
    "profile:contact:read",
  ],
  "President's Office Staff": [
    "dashboard:read", "notifications:read", "messages:read",
  ],
  "System Administrator": [
    "dashboard:read", "users:manage", "users:read", "users:request",
    "notifications:read",
  ],
};

export const roleNames = Object.keys(expectedRolePermissions) as RoleName[];
