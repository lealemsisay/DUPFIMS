import "./setup-env";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

function source(relativePath: string) {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

test("the dashboard shell has a collapsible sidebar with independent persistent scroll", () => {
  const shell = source("src/components/dashboard-shell.tsx");
  const css = source("src/app/globals.css");

  assert.match(shell, /className="sidebar-menu-button"/);
  assert.match(shell, /onClick=\{toggleNavigation\}/);
  assert.match(shell, /ref=\{sidebarRef\}/);
  assert.match(shell, /dashboard-sidebar-scroll-position/);
  assert.match(shell, /scroll=\{false\}/);
  assert.match(shell, /className="sidebar-backdrop"/);
  assert.match(css, /\.dashboard-frame\.is-collapsed/);
  assert.match(css, /\.dashboard-sidebar\s*\{[\s\S]*?overflow-y:\s*auto/);
  assert.match(css, /\.dashboard-main\s*\{[\s\S]*?overflow-y:\s*auto/);
  assert.match(css, /\.dashboard-sidebar\.is-open/);
});

test("global tables use continuous scrolling with incremental loading, not pagination", () => {
  const ui = source("src/components/user-management.tsx");
  const css = source("src/app/globals.css");

  assert.match(ui, /user-table user-table-compact/);
  assert.match(ui, /className="user-sort-button"/);
  assert.match(ui, /aria-sort=/);
  assert.match(ui, /InfiniteScrollSentinel/);
  assert.doesNotMatch(ui, /className="user-pagination"/);
  assert.doesNotMatch(ui, /aria-label="Previous page"/);
  assert.doesNotMatch(ui, /aria-label="Next page"/);
  assert.doesNotMatch(ui, /Rows per page/i);
  assert.match(ui, /data-label="Actions"/);
  assert.match(ui, /Change username/);
  assert.match(css, /\.user-table-compact\s*\.user-col-actions/);
  assert.match(css, /@media \(max-width: 900px\)/);
  assert.match(css, /\.user-list-card \.user-table-compact td::before/);
});
