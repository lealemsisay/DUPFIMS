import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canAccessDashboardRoute,
  dashboardRoutePermissions,
  isDashboardRoute,
} from "../src/lib/module-access";
import { expectedRolePermissions, roleNames } from "./helpers/role-permissions";

/**
 * Server-rendered dashboard page/menu access matrix.
 *
 * The page guards and the navigation menu both call `canAccessDashboardRoute`,
 * so this proves the routes rendered for every seeded role without duplicating
 * the checks in each page.
 */
test("dashboard route access matrix matches each role's permissions", () => {
  for (const role of roleNames) {
    const permissions = expectedRolePermissions[role];
    const has = (key: string) => permissions.includes(key);
    const expected: Record<string, boolean> = {
      dashboard: has("dashboard:read"),
      students: has("student:read"),
      cases: has("case:read"),
      information: has("information:read") || has("information:submit"),
      notifications: has("notifications:read"),
      messages: has("messages:read"),
      reports: has("reports:read") || has("reports:manage"),
      users: has("users:read"),
      "account-requests": has("users:request"),
      "account-approvals": has("users:approve"),
      campuses: has("campuses:manage"),
      settings: has("customfields:manage"),
      profile: has("dashboard:read"),
      // Every authenticated account may view its own audit history; the
      // backend restricts the records themselves.
      "audit-logs": true,
      "forwarded-cases": has("case:forwarded:read"),
      "forwarded-information": has("information:forwarded:read"),
    };
    assert.deepEqual(
      Object.keys(expected).sort(),
      Object.keys(dashboardRoutePermissions).sort(),
      "route matrix covers every dashboard route",
    );
    for (const [route, allowed] of Object.entries(expected)) {
      assert.equal(
        canAccessDashboardRoute(route, permissions),
        allowed,
        `${role} access to /dashboard/${route}`,
      );
    }
  }
});

test("unknown routes and unauthenticated-style empty permissions are handled safely", () => {
  assert.equal(isDashboardRoute("cases"), true);
  assert.equal(isDashboardRoute("cases/../admin"), false);
  assert.equal(canAccessDashboardRoute("definitely-not-a-module", ["dashboard:read"]), false);
  assert.equal(canAccessDashboardRoute("cases", []), false);
  assert.equal(canAccessDashboardRoute("audit-logs", []), true);
  assert.equal(canAccessDashboardRoute("information", ["information:submit"]), true);
  assert.equal(canAccessDashboardRoute("reports", ["reports:manage"]), true);
  assert.equal(canAccessDashboardRoute("settings", ["settings:manage"]), false);
});

test("university leadership route visibility is intentional and restricted", () => {
  const chair = expectedRolePermissions["President's Office Chairman"];
  assert.equal(canAccessDashboardRoute("audit-logs", chair), true);
  assert.equal(canAccessDashboardRoute("users", chair), true);
  assert.equal(canAccessDashboardRoute("account-approvals", chair), true);
  assert.equal(canAccessDashboardRoute("account-requests", chair), false);
  assert.equal(canAccessDashboardRoute("information", chair), false);
  assert.equal(canAccessDashboardRoute("forwarded-information", chair), true);
  assert.equal(canAccessDashboardRoute("cases", chair), false);
  assert.equal(canAccessDashboardRoute("students", chair), false);

  const president = expectedRolePermissions["University President"];
  assert.equal(canAccessDashboardRoute("cases", president), false);
  assert.equal(canAccessDashboardRoute("users", president), true);
  assert.equal(canAccessDashboardRoute("campuses", president), true);
  assert.equal(canAccessDashboardRoute("information", president), false);
  assert.equal(canAccessDashboardRoute("forwarded-information", president), true);
  assert.equal(canAccessDashboardRoute("account-approvals", president), true);
  assert.equal(canAccessDashboardRoute("audit-logs", president), true);
  assert.equal(canAccessDashboardRoute("reports", president), true);

  const admin = expectedRolePermissions["System Administrator"];
  assert.equal(canAccessDashboardRoute("campuses", admin), false);
  assert.equal(canAccessDashboardRoute("information", admin), false);
  assert.equal(canAccessDashboardRoute("forwarded-information", admin), false);

  const standard = expectedRolePermissions["Women Affairs"];
  assert.equal(canAccessDashboardRoute("audit-logs", standard), true);
  assert.equal(canAccessDashboardRoute("cases", standard), true);
  assert.equal(canAccessDashboardRoute("students", standard), true);
  assert.equal(canAccessDashboardRoute("information", standard), true);
  assert.equal(canAccessDashboardRoute("users", standard), false);
  assert.equal(canAccessDashboardRoute("account-approvals", standard), false);
});
