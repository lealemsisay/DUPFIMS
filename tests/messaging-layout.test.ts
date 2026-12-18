import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

function source(relativePath: string) {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

test("messaging page fills the viewport and only the history scrolls", () => {
  const css = source("src/app/globals.css");
  const shell = source("src/components/dashboard-shell.tsx");

  // The dashboard marks the messages route so the page can own its height.
  assert.match(shell, /dashboard-main\$\{isMessaging \? " is-messaging" : ""\}/);

  // The page is a flex column that never scrolls as a whole.
  const page = css.match(/\.dashboard-main\.is-messaging\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(page, /display:\s*flex/);
  assert.match(page, /flex-direction:\s*column/);
  assert.match(page, /overflow:\s*hidden/);
  assert.match(page, /100dvh/);
  assert.match(page, /safe-area-inset-bottom/);

  // The chat panel fills the remaining space and cannot grow past it.
  const layout = css.match(/\.messaging-layout\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(layout, /flex:\s*1 1 auto/);
  assert.match(layout, /min-height:\s*0/);
  assert.doesNotMatch(layout, /height:\s*clamp\(560px/);

  // The thread is a flex column; only the message history is scrollable.
  const thread = css.match(/\.messaging-thread\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(thread, /display:\s*flex/);
  assert.match(thread, /flex-direction:\s*column/);
  assert.match(thread, /min-height:\s*0/);
  assert.match(thread, /overflow:\s*hidden/);

  const history = css.match(/\.messaging-messages\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(history, /flex:\s*1 1 auto/);
  assert.match(history, /min-height:\s*0/);
  assert.match(history, /overflow-y:\s*auto/);
  assert.match(history, /overscroll-behavior:\s*contain/);

  // The composer stays outside the scroll area and keeps its own height.
  const composer = css.match(/\.messaging-composer\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(composer, /flex:\s*0 0 auto/);
  assert.match(composer, /safe-area-inset-bottom/);

  // Mobile keeps the same full-height layout instead of a viewport guess.
  assert.match(css, /\.messaging-layout\.show-thread \.messaging-thread/);
  assert.doesNotMatch(css, /height:\s*calc\(100vh - 190px\)/);
});

test("chat composer is outside the scroll container and polling is stable", () => {
  const workspace = source("src/components/messages-workspace.tsx");

  // The component must close the history container before rendering the form.
  const historyOpen = workspace.indexOf('<div className="messaging-messages">');
  const historyClose = workspace.indexOf("</div>", workspace.indexOf("<div ref={messagesEndRef} />"));
  const composerOpen = workspace.indexOf('<form className="messaging-composer"');
  assert.ok(historyOpen > 0, "message history exists");
  assert.ok(historyClose > historyOpen, "message history closes");
  assert.ok(composerOpen > historyClose, "composer follows the closed history container");

  // Polling is short, pauses for hidden tabs, and never targets a stale thread.
  assert.match(workspace, /window\.setInterval\(\(\) => \{/);
  assert.match(workspace, /\}, 3000\);/);
  assert.match(workspace, /document\.visibilityState === "hidden"/);
  assert.match(workspace, /activeThreadIdRef\.current/);
  assert.match(workspace, /requestId !== threadRefreshSeqRef\.current/);

  // The mobile keyboard is handled through the visual viewport.
  assert.match(workspace, /window\.visualViewport/);
  assert.match(workspace, /--messaging-visible-height/);
  assert.doesNotMatch(workspace, /\.scrollIntoView\s*\(/);

  // Pressing Enter in the composer sends the message (Shift+Enter adds a newline).
  const composerSlice = workspace.slice(composerOpen, workspace.indexOf("</form>", composerOpen));
  assert.match(composerSlice, /event\.key === "Enter"/);
  assert.match(composerSlice, /!event\.shiftKey/);
  assert.match(composerSlice, /submitDraftMessage\(\)/);
});

test("new conversation dialog disables auto-selected creator and separates direct vs group selection", () => {
  const workspace = source("src/components/messages-workspace.tsx");

  assert.match(workspace, /is-self-disabled/);
  assert.match(workspace, /Automatically selected/);
  assert.match(workspace, /recipient\.id !== currentUserId/);
  assert.match(workspace, /type=\{groupMode \? "checkbox" : "radio"\}/);
  assert.match(workspace, /setSelectedRecipients\(\(current\) => current\.slice\(0, 1\)\)/);
});

test("sidebar header keeps the New message button unobstructed inside the 320px sidebar", () => {
  const workspace = source("src/components/messages-workspace.tsx");
  const headerStart = workspace.indexOf('<div className="messaging-sidebar-header">');
  const searchStart = workspace.indexOf('<div className="messaging-search">', headerStart);
  assert.ok(headerStart > 0 && searchStart > headerStart);
  const headerSlice = workspace.slice(headerStart, searchStart);
  assert.match(headerSlice, /onClick=\{openCompose\}/);
  assert.match(headerSlice, /New message/);
  assert.doesNotMatch(headerSlice, /messaging-history-toggle/);
  assert.match(workspace, /Your current role permissions allow reading messages only\./);

  const migration = source(
    "prisma/migrations/20261218000000_backfill_messaging_send_permissions/migration.sql",
  );
  assert.match(migration, /'messages:send'/);
  assert.doesNotMatch(migration, /President''s Office Staff/);

  // Conversation list items are <button> elements; avatars inside them must not render nested <button> triggers.
  const convStart = workspace.indexOf("className={`messaging-conversation");
  const convEnd = workspace.indexOf("</button>", convStart);
  assert.ok(convStart > 0 && convEnd > convStart);
  const convSlice = workspace.slice(convStart, convEnd);
  assert.match(convSlice, /<ProfilePhotoImage[\s\S]*previewable=\{false\}/);
});




