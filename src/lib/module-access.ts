/**
 * Single source of truth for dashboard route visibility.
 *
 * The same map drives the server-rendered page guard and the navigation menu so
 * that "page access" can never disagree with "menu access". A route is
 * accessible when the active account holds *any* of its listed permissions.
 *
 * `audit-logs` intentionally has no required permission: every authenticated
 * account may open the page, but the backend restricts non-leadership accounts
 * to their own audit history only.
 */
export const dashboardRoutePermissions = {
  dashboard: ["dashboard:read"],
  students: ["student:read"],
  cases: ["case:read"],
  information: ["information:read", "information:submit"],
  notifications: ["notifications:read"],
  messages: ["messages:read"],
  reports: ["reports:read", "reports:manage"],
  users: ["users:read"],
  "account-requests": ["users:request"],
  "account-approvals": ["users:approve"],
  campuses: ["campuses:manage"],
  settings: ["customfields:manage"],
  profile: ["dashboard:read"],
  "audit-logs": [],
  "forwarded-cases": ["case:forwarded:read"],
  "forwarded-information": ["information:forwarded:read"],
} as const satisfies Record<string, readonly string[]>;

export type DashboardRoute = keyof typeof dashboardRoutePermissions;

export function isDashboardRoute(route: string): route is DashboardRoute {
  return Object.prototype.hasOwnProperty.call(dashboardRoutePermissions, route);
}

export function canAccessDashboardRoute(
  route: string,
  permissions: readonly string[],
): boolean {
  if (!isDashboardRoute(route)) return false;
  const required = dashboardRoutePermissions[route];
  return required.length === 0 || required.some((key) => permissions.includes(key));
}
