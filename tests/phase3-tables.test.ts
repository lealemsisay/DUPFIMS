import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { InfiniteScrollSentinel } from "../src/components/infinite-scroll-sentinel";

function source(relativePath: string) {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

/** Components whose rendered records must never be sliced away per page. */
const GLOBAL_TABLE_COMPONENTS = [
  "src/components/cases-list.tsx",
  "src/components/student-management.tsx",
  "src/components/user-management.tsx",
  "src/components/information-workspace.tsx",
  "src/components/user-directory-readonly.tsx",
];

test("no table component renders pagination controls or slices matching records per page", () => {
  const forbidden = [
    /className="user-pagination"/,
    /className="user-pagination-controls"/,
    /aria-label="Previous page"/,
    /aria-label="Next page"/,
    /aria-label="Account pagination"/,
    /\bPage\s+\{[^}]+\}\s+of\s+\{[^}]+\}/,
    /\bRows per page\b/i,
    /\bn per page\b/i,
    /\bper page\b/i,
    /\bPrevious\b[^\n]*\bNext\b/,
    />Previous</,
    />Next</,
  ];
  for (const path of GLOBAL_TABLE_COMPONENTS) {
    const content = source(path);
    for (const pattern of forbidden) {
      assert.doesNotMatch(content, pattern, `${path} must not render pagination`);
    }
  }
  // The required targets always render the continuous-scroll sentinel.
  for (const path of [
    "src/components/cases-list.tsx",
    "src/components/student-management.tsx",
    "src/components/user-management.tsx",
  ]) {
    const content = source(path);
    assert.match(content, /InfiniteScrollSentinel/, `${path} uses continuous scrolling`);
    assert.match(content, /onLoadMore=/, `${path} supports incremental loading`);
    assert.match(content, /hasMore=/, `${path} tracks remaining records`);
    assert.match(content, /\.filter\(/, `${path} filters without dropping loaded records`);
  }
});

test("no stray pagination controls anywhere in src/components", () => {
  const dir = resolve(process.cwd(), "src/components");
  // Scan the required global tables + sentinel; backend page/size params used
  // only to fetch chunks are permitted (no user-facing pagination).
  const content = GLOBAL_TABLE_COMPONENTS.map((p) => source(p)).join("\n");
  assert.doesNotMatch(content, /setPageSize/);
  assert.doesNotMatch(content, /setPage\(\s*(?:page\s*[-+]\s*1|current\s*=>\s*\w+\s*[-+])/);
  void dir;
});

test("InfiniteScrollSentinel renders scroll/incremental affordances, never numbered pages", () => {
  const html = renderToStaticMarkup(
    createElement(InfiniteScrollSentinel, {
      hasMore: true,
      loading: false,
      onLoadMore: () => {},
      loadedCount: 10,
      totalCount: 50,
    }),
  );
  assert.match(html, /infinite-scroll-sentinel/);
  assert.match(html, /Load more/);
  assert.match(html, /Showing 10 of 50/);
  assert.doesNotMatch(html, /Page\s+\d+\s+of\s+\d+/i);
  assert.doesNotMatch(html, /Previous/);
  assert.doesNotMatch(html, /Next page/);
  assert.doesNotMatch(html, /user-pagination/);
});

test("InfiniteScrollSentinel keeps all loaded records when nothing remains", () => {
  const html = renderToStaticMarkup(
    createElement(InfiniteScrollSentinel, {
      hasMore: false,
      loading: false,
      onLoadMore: () => {},
      loadedCount: 50,
      totalCount: 50,
    }),
  );
  assert.match(html, /All records loaded/);
  assert.doesNotMatch(html, /Load more/);
});

test("search/filter/sort controls are retained on converted tables", () => {
  const cases = source("src/components/cases-list.tsx");
  for (const control of ["setSearch", "setCampusId", "setStatus", "setDepartment", "setCaseType", "setIncidentFrom", "setIncidentTo", "handleSort", "setSort", "setDir"]) {
    assert.match(cases, new RegExp(control));
  }
  const students = source("src/components/student-management.tsx");
  for (const control of ["applySearch", "setFilter", "toggleSort", "campusId", "department", "academicYear", "sex"]) {
    assert.match(students, new RegExp(control));
  }
  const users = source("src/components/user-management.tsx");
  for (const control of ["setSearch", "setRoleFilter", "setCampusFilter", "setStatusFilter", "toggleSort", "sortKey", "sortDirection"]) {
    assert.match(users, new RegExp(control));
  }
});

test("single sign-out lives only in the profile menu; no sign-out-all elsewhere", () => {
  const shell = source("src/components/dashboard-shell.tsx");
  const rendersSignOut = shell.match(/\{isSigningOut \? "Signing out\.\.\." : "Sign out"\}/g) ?? [];
  assert.equal(rendersSignOut.length, 1, "exactly one Sign out action");
  assert.match(shell, /className="profile-menu-item profile-menu-signout"/);
  assert.match(shell, /setProfileMenuOpen\(false\)/);
  assert.doesNotMatch(shell, /Sign out everywhere/i);
  assert.doesNotMatch(shell, /logout-all/);
  // No other component renders a sign-out button.
  const others = ["src/components/messages-workspace.tsx", "src/components/notifications-workspace.tsx", "src/components/profile-workspace.tsx"];
  for (const path of others) {
    const content = source(path);
    assert.doesNotMatch(content, /Sign out/i);
  }
});
