import "./setup-env";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { prisma } from "../backend/prisma";
import { canViewProfile } from "../backend/profile/profile-routes";
import { listRecipients, createConversation } from "../backend/messaging/messaging-service";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser } from "./helpers/fixtures";
import { listUsers } from "../backend/users/user-repository";

after(async () => prisma.$disconnect());

test("System Administrator accounts are hidden from other users across directory, profile, and messaging; only SA can see own profile", async () => {
  await resetTestDatabase();
  const sa = await createFixtureUser({ fullName: "Technical Admin", username: "hidden.sa", roleName: "System Administrator", password: "Temp1234" });
  const chairman = await createFixtureUser({ fullName: "Office Chairman", username: "visible.chair", roleName: "President's Office Chairman", password: "Temp1234" });
  const pfp = await createFixtureUser({ fullName: "PF President", username: "visible.pfp", roleName: "Peace Forum President", password: "Temp1234" });

  // Profile API access helper
  assert.equal(canViewProfile(chairman.id, new Set(["President's Office Chairman"]), sa.id, new Set(["System Administrator"])), false);
  assert.equal(canViewProfile(pfp.id, new Set(["Peace Forum President"]), sa.id, new Set(["System Administrator"])), false);
  assert.equal(canViewProfile(sa.id, new Set(["System Administrator"]), sa.id, new Set(["System Administrator"])), true);
  assert.equal(canViewProfile(sa.id, new Set(["System Administrator"]), chairman.id, new Set(["President's Office Chairman"])), false); // SA gets no broader profile access
  assert.equal(canViewProfile(chairman.id, new Set(["President's Office Chairman"]), chairman.id, new Set(["President's Office Chairman"])), true);

  // Directory/account query filters SA targets for non-SA callers.
  const chairRows = await listUsers("President's Office Chairman", {}, 1, 100);
  assert.ok(!chairRows.users.some((user) => user.id === sa.id));
  assert.ok(chairRows.total >= 1);
  const pfpRows = await listUsers("Peace Forum President", {}, 1, 100);
  assert.ok(!pfpRows.users.some((user) => user.id === sa.id));

  // Messaging recipient discovery + send-time checks reject SA targets.
  const recipients = await listRecipients(chairman.id, new Set(["messages:read", "messages:send"]));
  assert.ok(!recipients.recipients.some((recipient) => recipient.id === sa.id));
  await assert.rejects(
    () => createConversation(chairman.id, new Set(["messages:read", "messages:send"]), { type: "DIRECT", participantIds: [sa.id] }),
    /System Administrator accounts cannot receive institutional messages|One or more selected recipients cannot receive messages/,
  );
});
