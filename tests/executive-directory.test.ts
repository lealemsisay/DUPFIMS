import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  EXECUTIVE_MEMBER_ROLES,
  isExecutiveMemberRole,
} from "../src/lib/executive-roles";

function source(relativePath: string) {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

test("the PF Executive Members role list is usable from server components", () => {
  // The original runtime crash was `EXECUTIVE_MEMBER_ROLES.includes is not a
  // function` because the array was imported from a "use client" module.
  assert.equal(typeof EXECUTIVE_MEMBER_ROLES.includes, "function");
  assert.equal(isExecutiveMemberRole("Peace Forum President"), true);
  assert.equal(isExecutiveMemberRole("Campus Police"), true);
  assert.equal(isExecutiveMemberRole("System Administrator"), false);
  assert.equal(isExecutiveMemberRole("Women Affairs"), true);

  const page = source("src/app/dashboard/executive-members/page.tsx");
  assert.match(page, /from "@\/lib\/executive-roles"/);
  assert.doesNotMatch(page, /EXECUTIVE_MEMBER_ROLES[\s\S]*from "@\/components\/executive-members"/);

  // Client modules must not be the source of values consumed by server code.
  const client = source("src/components/executive-members.tsx");
  assert.match(client, /^"use client";/);
  assert.doesNotMatch(client, /export const EXECUTIVE_MEMBER_ROLES/);
  assert.match(client, /from "@\/lib\/executive-roles"/);
});

test("the directory is labelled PF Executive Members in navigation and heading", () => {
  const shell = source("src/components/dashboard-shell.tsx");
  assert.match(shell, /label: "PF Executive Members"/);
  assert.match(shell, /href: "\/dashboard\/executive-members"/);
  const directory = source("src/components/executive-members.tsx");
  assert.match(directory, /PF Executive Members<\/h1>/);
});
