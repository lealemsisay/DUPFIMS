/**
 * Roles that may open the PF Executive Members directory and appear in it.
 *
 * This lives outside any `"use client"` module: a server component importing a
 * value from a client module receives a client reference, not the value, so
 * `EXECUTIVE_MEMBER_ROLES.includes` would fail at runtime.
 */
export const EXECUTIVE_MEMBER_ROLES = [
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

export type ExecutiveMemberRole = (typeof EXECUTIVE_MEMBER_ROLES)[number];

export function isExecutiveMemberRole(role: string): role is ExecutiveMemberRole {
  return (EXECUTIVE_MEMBER_ROLES as readonly string[]).includes(role);
}
