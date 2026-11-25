import "./setup-env";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "node:test";
import { PasswordInput } from "../src/components/password-input";

function source(relativePath: string) {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

test("the shared password input renders a hidden field with a visibility toggle", () => {
  const markup = renderToStaticMarkup(
    createElement(PasswordInput, {
      name: "password",
      autoComplete: "new-password",
    }),
  );
  assert.match(markup, /type="password"/);
  assert.match(markup, /class="password-field"/);
  assert.match(markup, /class="password-toggle"/);
  assert.match(markup, /aria-label="Show password"/);
});

test("account creation, account requests, and password changes use independent password toggles", () => {
  assert.equal(
    (source("src/components/user-management.tsx").match(/<PasswordInput/g) ?? [])
      .length,
    4,
    "leadership creation and admin password reset must each have two toggles",
  );
  assert.equal(
    (
      source("src/components/account-request-workspace.tsx").match(
        /<PasswordInput/g,
      ) ?? []
    ).length,
    2,
  );
  assert.equal(
    (source("src/components/change-password-form.tsx").match(/<PasswordInput/g) ?? [])
      .length,
    3,
  );

  const loginForm = source("src/components/login-form.tsx");
  assert.match(loginForm, /passwordVisible/);
  assert.match(loginForm, /EyeOff/);
  assert.match(loginForm, /aria-label=\{passwordVisible/);
});
