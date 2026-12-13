import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import test, { after, before } from "node:test";
import type { Server } from "node:http";
import { formatAuditEntry } from "../src/lib/audit-formatter";

// Configure isolated in-memory database and deterministic test credentials
// before loading the Express app and Prisma client.
process.env.USE_MOCK_DB = "true";
Reflect.set(process.env, "NODE_ENV", "test");
process.env.DEMO_ACTOR_PASSWORD = "TestPassword123!";
process.env.DEMO_PRESIDENT_PASSWORD = "TestPassword123!";
process.env.DEMO_ADMIN_PASSWORD = "TestPassword123!";
process.env.DEMO_SECRETARY_PASSWORD = "TestPassword123!";

let server: Server;
let baseUrl = "";
const cookiesByUsername = new Map<string, string>();

const ALL_PEACE_FORUM_USERNAMES = [
  "president",
  "vp",
  "secretary",
  "representative",
  "peacevalues",
  "womenaffairs",
  "media",
  "earlywarning",
  "commandpost",
  "campuspolice",
] as const;

async function loginAs(username: string): Promise<string> {
  const cached = cookiesByUsername.get(username);
  if (cached) return cached;
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://localhost:3000",
    },
    body: JSON.stringify({ username, password: "TestPassword123!" }),
  });
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  assert.equal(
    response.status,
    200,
    `Expected login for ${username} to succeed, got ${response.status}: ${JSON.stringify(body)}`,
  );
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie, `Expected session cookie for ${username}`);
  const sessionCookie = setCookie.split(";")[0];
  cookiesByUsername.set(username, sessionCookie);
  return sessionCookie;
}

async function apiAs(
  username: string,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; data: Record<string, unknown> }> {
  const cookie = await loginAs(username);
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      Cookie: cookie,
      Origin: "http://localhost:3000",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const data = ((await response.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  return { status: response.status, data };
}

before(async () => {
  const { app } = await import("../backend/server");
  await new Promise<void>((resolveStart) => {
    server = app.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolveStart();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test("1. University President notification rules & 2. Sidebar message notification unread counts", async () => {
  const { prisma } = await import("../backend/prisma");
  const presidentUser = await prisma.user.findUniqueOrThrow({ where: { username: "universitypresident" } });
  const pfPresident = await prisma.user.findUniqueOrThrow({ where: { username: "president" } });
  const pfVp = await prisma.user.findUniqueOrThrow({ where: { username: "vp" } });
  const secretary = await prisma.user.findUniqueOrThrow({ where: { username: "secretary" } });

  const initialPresNotifCount = await prisma.notification.count({
    where: { recipientId: presidentUser.id },
  });

  // Ordinary private message between PF President and PF VP: must NOT notify University President.
  const convRes = await apiAs("president", "/api/messaging/conversations", {
    method: "POST",
    body: JSON.stringify({ type: "DIRECT", participantIds: [pfVp.id] }),
  });
  assert.equal(convRes.status, 201);
  const conversationId = (convRes.data.conversation as { id: string }).id;

  const sendRes = await apiAs("president", `/api/messaging/conversations/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({ body: "Routine Peace Forum check-in message" }),
  });
  assert.equal(sendRes.status, 201);

  const afterPrivateMsgPresNotifCount = await prisma.notification.count({
    where: { recipientId: presidentUser.id },
  });
  assert.equal(
    afterPrivateMsgPresNotifCount,
    initialPresNotifCount,
    "University President must NOT be notified about unrelated ordinary messages.",
  );

  // Check sidebar message notification unread count for PF VP (recipient) without marking read.
  const vpList1 = await apiAs("vp", "/api/messaging/conversations");
  assert.equal(vpList1.status, 200);
  const vpConvs1 = vpList1.data.conversations as Array<{ id: string; unreadCount: number; lastMessage?: { body: string } }>;
  const targetConv1 = vpConvs1.find((c) => c.id === conversationId);
  assert.ok(targetConv1, "Recipient should see conversation in message notification list");
  assert.equal(targetConv1.unreadCount, 1, "Unread count should be 1 before opening");

  // Re-listing for sidebar notification panel must NOT mark message read.
  const vpList2 = await apiAs("vp", "/api/messaging/conversations");
  const targetConv2 = (vpList2.data.conversations as Array<{ id: string; unreadCount: number }>).find(
    (c) => c.id === conversationId,
  );
  assert.equal(targetConv2?.unreadCount, 1, "Listing notifications must NOT mark messages read");

  // Only when recipient opens/marks the conversation read does unreadCount drop to 0.
  const markReadRes = await apiAs("vp", `/api/messaging/conversations/${conversationId}/read`, {
    method: "PATCH",
    body: JSON.stringify({}),
  });
  assert.equal(markReadRes.status, 200);

  const vpList3 = await apiAs("vp", "/api/messaging/conversations");
  const targetConv3 = (vpList3.data.conversations as Array<{ id: string; unreadCount: number }>).find(
    (c) => c.id === conversationId,
  );
  assert.equal(targetConv3?.unreadCount, 0, "Unread count should become 0 after viewing conversation");

  // Direct message TO the University President DOES notify the University President.
  const directToPres = await apiAs("president", "/api/messaging/conversations", {
    method: "POST",
    body: JSON.stringify({ type: "DIRECT", participantIds: [presidentUser.id] }),
  });
  assert.equal(directToPres.status, 201);
  const presConvId = (directToPres.data.conversation as { id: string }).id;
  const sendToPres = await apiAs("president", `/api/messaging/conversations/${presConvId}/messages`, {
    method: "POST",
    body: JSON.stringify({ body: "Direct message specifically addressed to the University President" }),
  });
  assert.equal(sendToPres.status, 201);
  const afterDirectToPresCount = await prisma.notification.count({
    where: { recipientId: presidentUser.id },
  });
  assert.ok(
    afterDirectToPresCount > afterPrivateMsgPresNotifCount,
    "University President SHOULD be notified when directly messaged.",
  );

  // Role change and suspension notify University President.
  const womenRole = await prisma.role.findUniqueOrThrow({ where: { name: "Women Affairs" } });
  const roleChangeRes = await apiAs("universitypresident", `/api/users/${secretary.id}/role`, {
    method: "PATCH",
    body: JSON.stringify({
      roleId: womenRole.id,
      confirm: true,
      reason: "Reassigned to Women Affairs coordination.",
    }),
  });
  assert.equal(roleChangeRes.status, 200);

  const presNotifsAfterRole = await prisma.notification.findMany({
    where: { recipientId: presidentUser.id },
  });
  assert.ok(
    presNotifsAfterRole.some((n) => n.title.toLowerCase().includes("role")),
    "University President should be notified when a user's role is changed.",
  );

  // Restore Secretary role cleanly for subsequent tests.
  const secRole = await prisma.role.findUniqueOrThrow({ where: { name: "Secretary" } });
  const restoreRoleRes = await apiAs("universitypresident", `/api/users/${secretary.id}/role`, {
    method: "PATCH",
    body: JSON.stringify({
      roleId: secRole.id,
      confirm: true,
      reason: "Restored Secretary assignment.",
    }),
  });
  assert.equal(restoreRoleRes.status, 200);

  // Account suspension notifies University President.
  const mediaUser = await prisma.user.findUniqueOrThrow({ where: { username: "media" } });
  const suspendRes = await apiAs("universitypresident", `/api/users/${mediaUser.id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "SUSPENDED" }),
  });
  assert.equal(suspendRes.status, 200);
  const presNotifsAfterSuspend = await prisma.notification.findMany({
    where: { recipientId: presidentUser.id },
  });
  assert.ok(
    presNotifsAfterSuspend.some((n) => n.title.toLowerCase().includes("suspended")),
    "University President should be notified when an account is suspended.",
  );
  // Restore active status for media user.
  const reactivateRes = await apiAs("universitypresident", `/api/users/${mediaUser.id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "ACTIVE" }),
  });
  assert.equal(reactivateRes.status, 200);
  void pfPresident;
});

test("3. Peace Forum Members directory accessible to all authorized PF roles with Block/Dorm and zero System Administrators", async () => {
  for (const username of ALL_PEACE_FORUM_USERNAMES) {
    const res = await apiAs(username, "/api/profile/peace-forum-members");
    assert.equal(res.status, 200, `${username} must be able to access Peace Forum Members`);
    const members = res.data.members as Array<{
      username: string;
      block?: string | null;
      dormitory?: string | null;
      department?: string | null;
      roles: Array<{ name: string }>;
    }>;
    assert.ok(members.length >= 10, `${username} should see approved Peace Forum members`);
    assert.equal(
      members.some((m) => m.roles.some((r) => r.name === "System Administrator")),
      false,
      "System Administrator accounts must never appear in Peace Forum Members",
    );
    const hasHousing = members.some((m) => Boolean(m.block) && Boolean(m.dormitory));
    assert.ok(hasHousing, "Peace Forum Members should include Block and Dorm housing details");
  }

  // System Administrator and President's Office Staff are NOT Peace Forum members.
  const saRes = await apiAs("admin", "/api/profile/peace-forum-members");
  assert.equal(saRes.status, 403, "System Administrator must not access Peace Forum Members directory");
  const staffRes = await apiAs("officestaff", "/api/profile/peace-forum-members");
  assert.equal(staffRes.status, 403, "President's Office Staff must not access Peace Forum Members directory");
});

test("4. Information Flow access restrictions, submission notifications, PF President forwarding, and University President distribution", async () => {
  const { prisma } = await import("../backend/prisma");
  const mainCampus = await prisma.campus.findFirstOrThrow({ where: { isActive: true } });
  const adminUser = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  const uniPresUser = await prisma.user.findUniqueOrThrow({ where: { username: "universitypresident" } });
  const uniVpUser = await prisma.user.findUniqueOrThrow({ where: { username: "universityvp" } });
  const chairmanUser = await prisma.user.findUniqueOrThrow({ where: { username: "chairman" } });
  const pfVpUser = await prisma.user.findUniqueOrThrow({ where: { username: "vp" } });
  const secUser = await prisma.user.findUniqueOrThrow({ where: { username: "secretary" } });
  const repUser = await prisma.user.findUniqueOrThrow({ where: { username: "representative" } });
  const womenUser = await prisma.user.findUniqueOrThrow({ where: { username: "womenaffairs" } });

  const peaceValuesUser = await prisma.user.findUniqueOrThrow({ where: { username: "peacevalues" } });

  const adminNotifBefore = await prisma.notification.count({ where: { recipientId: adminUser.id } });
  const uniPresNotifBefore = await prisma.notification.count({ where: { recipientId: uniPresUser.id } });

  // Approved Peace Forum executive member submits internal Peace Forum information.
  const createRes = await apiAs("peacevalues", "/api/information", {
    method: "POST",
    body: JSON.stringify({
      title: "Main Campus Dialogue Update",
      content: "Internal Peace Forum campus report awaiting review.",
      category: "General organizational report",
      priority: "NORMAL",
      campusId: mainCampus.id,
    }),
  });
  assert.equal(createRes.status, 201);
  const submissionId = (createRes.data as { id: string }).id;

  // Verify ALL Peace Forum roles can see it; University leadership CANNOT see unforwarded internal info.
  for (const pfUser of ["president", "vp", "secretary", "representative", "peacevalues", "womenaffairs"]) {
    const viewRes = await apiAs(pfUser, `/api/information/${submissionId}`);
    assert.equal(viewRes.status, 200, `${pfUser} must see Peace Forum information`);
  }
  for (const leadershipUser of ["universitypresident", "universityvp", "chairman"]) {
    const blockedRes = await apiAs(leadershipUser, `/api/information/${submissionId}`);
    assert.equal(
      blockedRes.status,
      404,
      `${leadershipUser} must NOT see unforwarded Peace Forum information`,
    );
  }
  // System Administrator and President's Office Staff are denied Information API completely.
  assert.equal((await apiAs("admin", "/api/information")).status, 403);
  assert.equal((await apiAs("officestaff", "/api/information")).status, 403);

  // Verify notifications on new information: PF President/VP/Secretary/Rep/Executive notified; SA & University President NOT notified.
  for (const recipient of [pfVpUser, secUser, repUser, womenUser]) {
    const found = await prisma.notification.findFirst({
      where: { recipientId: recipient.id, title: "New Peace Forum information submitted" },
    });
    assert.ok(found, `Expected Peace Forum member ${recipient.username} to be notified`);
  }
  const submitterSelfNotif = await prisma.notification.findFirst({
    where: { recipientId: peaceValuesUser.id, title: "New Peace Forum information submitted" },
  });
  assert.equal(submitterSelfNotif, null, "Submitter should not receive duplicate self-notification");
  assert.equal(
    await prisma.notification.count({ where: { recipientId: adminUser.id } }),
    adminNotifBefore,
    "System Administrator must NOT be notified of Peace Forum information",
  );
  assert.equal(
    await prisma.notification.count({ where: { recipientId: uniPresUser.id } }),
    uniPresNotifBefore,
    "University President must NOT be notified of unforwarded Peace Forum information",
  );

  // Peace Forum President approves the internal submission.
  const reviewRes = await apiAs("president", `/api/information/${submissionId}/review`, {
    method: "POST",
    body: JSON.stringify({ decision: "APPROVED", note: "Approved by Peace Forum" }),
  });
  assert.equal(reviewRes.status, 200);

  // Non-PF-President (e.g. PF Vice President or Secretary) CANNOT forward to university leadership.
  assert.equal(
    (
      await apiAs("vp", `/api/information/${submissionId}/forward`, {
        method: "POST",
        body: JSON.stringify({ note: "Unauthorized forward attempt" }),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await apiAs("secretary", `/api/information/${submissionId}/forward`, {
        method: "POST",
        body: JSON.stringify({ note: "Unauthorized forward attempt" }),
      })
    ).status,
    403,
  );

  // Peace Forum President formally forwards approved information to University President.
  const forwardRes = await apiAs("president", `/api/information/${submissionId}/forward`, {
    method: "POST",
    body: JSON.stringify({ note: "Formally escalated for university leadership review" }),
  });
  assert.equal(forwardRes.status, 200);
  assert.equal((forwardRes.data as { forwardedToLeadership: boolean }).forwardedToLeadership, true);

  // University President can now see it; University VP & Chairman STILL cannot until University President approves.
  assert.equal((await apiAs("universitypresident", `/api/information/${submissionId}`)).status, 200);
  assert.equal((await apiAs("universityvp", `/api/information/${submissionId}`)).status, 404);
  assert.equal((await apiAs("chairman", `/api/information/${submissionId}`)).status, 404);

  // University President approves and distributes to university leadership (excluding System Administrator).
  const uniApproveRes = await apiAs(
    "universitypresident",
    `/api/information/${submissionId}/university-approve`,
    {
      method: "POST",
      body: JSON.stringify({ note: "Approved for university leadership action" }),
    },
  );
  assert.equal(uniApproveRes.status, 200);

  // University Vice President & President's Office Chairman can now read the distributed item and received notifications.
  assert.equal((await apiAs("universityvp", `/api/information/${submissionId}`)).status, 200);
  assert.equal((await apiAs("chairman", `/api/information/${submissionId}`)).status, 200);

  for (const leader of [uniPresUser, uniVpUser, chairmanUser]) {
    const distributedNotif = await prisma.notification.findFirst({
      where: {
        recipientId: leader.id,
        title: "Forwarded information approved and distributed",
      },
    });
    assert.ok(distributedNotif, `Expected ${leader.username} to receive distributed notification`);
  }
  assert.equal(
    await prisma.notification.count({ where: { recipientId: adminUser.id } }),
    adminNotifBefore,
    "System Administrator must remain excluded from leadership information distribution",
  );
});

test("5. Account request creation permissions & split approval authority (President's Office vs University President)", async () => {
  const { prisma } = await import("../backend/prisma");
  const pfVpRole = await prisma.role.findUniqueOrThrow({ where: { name: "Peace Forum Vice President" } });
  const secRole = await prisma.role.findUniqueOrThrow({ where: { name: "Secretary" } });
  const uniVpRole = await prisma.role.findUniqueOrThrow({ where: { name: "University Vice President" } });
  const freePosition = await prisma.universityVicePresidentPosition.findFirstOrThrow({
    where: { isActive: true, assignedUserId: null },
  });

  // PF Vice President, Secretary, Chairman, and Office Staff MUST be denied account request creation.
  for (const deniedUsername of ["vp", "secretary", "chairman", "officestaff"]) {
    const res = await apiAs(deniedUsername, "/api/account-requests", {
      method: "POST",
      body: JSON.stringify({
        fullName: "Unauthorized Attempt",
        username: `unauth_${deniedUsername}`,
        email: `unauth_${deniedUsername}@du.edu.et`,
        phoneNumber: null,
        password: "Temp1234!",
        roleId: pfVpRole.id,
        campusId: null,
        organizationalUnitId: null,
        mustChangePassword: true,
      }),
    });
    assert.equal(
      res.status,
      403,
      `${deniedUsername} must be rejected from creating account requests`,
    );
  }

  // Peace Forum President submits a Peace Forum Vice President request -> routed ONLY to President's Office Chairman.
  const uniPresUser = await prisma.user.findUniqueOrThrow({ where: { username: "universitypresident" } });
  const uniPresNotifBeforePfReq = await prisma.notification.count({
    where: { recipientId: uniPresUser.id },
  });

  const pfReqRes = await apiAs("president", "/api/account-requests", {
    method: "POST",
    body: JSON.stringify({
      fullName: "New PF Vice President",
      username: "new_pf_vp_candidate",
      email: "new.pf.vp@du.edu.et",
      phoneNumber: null,
      password: "Temp1234!",
      roleId: pfVpRole.id,
      campusId: null,
      organizationalUnitId: null,
      mustChangePassword: true,
    }),
  });
  assert.equal(pfReqRes.status, 201);
  const pfReqId = (pfReqRes.data.request as { id: string }).id;

  // University President must NOT be notified or allowed to approve PF VP / PF executive requests.
  assert.equal(
    await prisma.notification.count({ where: { recipientId: uniPresUser.id } }),
    uniPresNotifBeforePfReq,
    "University President must not be notified for Peace Forum account requests routed to President's Office",
  );
  const uniPresAttemptPfApprove = await apiAs(
    "universitypresident",
    `/api/account-requests/${pfReqId}/decision`,
    {
      method: "POST",
      body: JSON.stringify({ decision: "APPROVED", reason: "Bypass attempt" }),
    },
  );
  assert.equal(
    uniPresAttemptPfApprove.status,
    403,
    "University President must not bypass President's Office approval for PF accounts",
  );

  // President's Office Chairman approves the PF Vice President request -> succeeds with exact requested role.
  const chairmanApproveRes = await apiAs(
    "chairman",
    `/api/account-requests/${pfReqId}/decision`,
    {
      method: "POST",
      body: JSON.stringify({ decision: "APPROVED", reason: "Verified by President's Office" }),
    },
  );
  assert.equal(chairmanApproveRes.status, 200);
  const approvedPfVp = await prisma.user.findUniqueOrThrow({
    where: { username: "new_pf_vp_candidate" },
    include: { roles: { include: { role: true } } },
  });
  assert.equal(approvedPfVp.status, "ACTIVE");
  assert.deepEqual(
    approvedPfVp.roles.map((r) => r.role.name),
    ["Peace Forum Vice President"],
  );

  // Also test Return for Correction with reason by President's Office on a Secretary request.
  const secReqRes = await apiAs("president", "/api/account-requests", {
    method: "POST",
    body: JSON.stringify({
      fullName: "Secretary Candidate",
      username: "sec_candidate_return",
      email: "sec.candidate@du.edu.et",
      phoneNumber: null,
      password: "Temp1234!",
      roleId: secRole.id,
      campusId: null,
      organizationalUnitId: null,
      mustChangePassword: true,
    }),
  });
  assert.equal(secReqRes.status, 201);
  const secReqId = (secReqRes.data.request as { id: string }).id;
  const returnRes = await apiAs("chairman", `/api/account-requests/${secReqId}/decision`, {
    method: "POST",
    body: JSON.stringify({
      decision: "RETURNED_FOR_CORRECTION",
      reason: "Please verify campus contact number.",
    }),
  });
  assert.equal(returnRes.status, 200);

  // System Administrator submits a University Vice President request -> routed ONLY to University President.
  const uvpReqRes = await apiAs("admin", "/api/account-requests", {
    method: "POST",
    body: JSON.stringify({
      fullName: "New University VP",
      username: "new_univ_vp",
      email: "new.univ.vp@du.edu.et",
      phoneNumber: null,
      password: "Temp1234!",
      roleId: uniVpRole.id,
      campusId: null,
      organizationalUnitId: null,
      positionId: freePosition.id,
      mustChangePassword: true,
    }),
  });
  assert.equal(uvpReqRes.status, 201);
  const uvpReqId = (uvpReqRes.data.request as { id: string }).id;

  // President's Office Chairman CANNOT approve a University Vice President request.
  const chairmanAttemptUvp = await apiAs(
    "chairman",
    `/api/account-requests/${uvpReqId}/decision`,
    {
      method: "POST",
      body: JSON.stringify({ decision: "APPROVED", reason: "Unauthorized bypass" }),
    },
  );
  assert.equal(
    chairmanAttemptUvp.status,
    403,
    "President's Office Chairman must not approve University Vice President accounts",
  );

  // University President approves the University Vice President request.
  const uniPresApproveUvp = await apiAs(
    "universitypresident",
    `/api/account-requests/${uvpReqId}/decision`,
    {
      method: "POST",
      body: JSON.stringify({ decision: "APPROVED", reason: "Authorized by University President" }),
    },
  );
  assert.equal(uniPresApproveUvp.status, 200);
});

test("6. Campus Management belongs exclusively to University President and strictly denies DELETE", async () => {
  // System Administrator and Peace Forum President cannot create/manage campuses.
  assert.equal(
    (
      await apiAs("admin", "/api/campuses", {
        method: "POST",
        body: JSON.stringify({ code: "SA_DENIED", name: "SA Denied Campus" }),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await apiAs("president", "/api/campuses", {
        method: "POST",
        body: JSON.stringify({ code: "PF_DENIED", name: "PF Denied Campus" }),
      })
    ).status,
    403,
  );

  // University President creates, views, edits, deactivates, and reactivates a campus.
  const createRes = await apiAs("universitypresident", "/api/campuses", {
    method: "POST",
    body: JSON.stringify({ code: "ODDA_NEW", name: "Odayaa Innovation Campus" }),
  });
  assert.equal(createRes.status, 201);
  const campusId = (createRes.data.campus as { id: string }).id;

  const listRes = await apiAs("universitypresident", "/api/campuses");
  assert.equal(listRes.status, 200);
  assert.ok(
    (listRes.data.campuses as Array<{ id: string }>).some((c) => c.id === campusId),
  );

  const editRes = await apiAs("universitypresident", `/api/campuses/${campusId}`, {
    method: "PUT",
    body: JSON.stringify({ code: "ODDA_NEW", name: "Odayaa Research Campus" }),
  });
  assert.equal(editRes.status, 200);

  const deactivateRes = await apiAs("universitypresident", `/api/campuses/${campusId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ isActive: false }),
  });
  assert.equal(deactivateRes.status, 200);

  const activateRes = await apiAs("universitypresident", `/api/campuses/${campusId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ isActive: true }),
  });
  assert.equal(activateRes.status, 200);

  // DELETE must be rejected with 405 even for University President and System Administrator.
  const deleteByPresident = await apiAs("universitypresident", `/api/campuses/${campusId}`, {
    method: "DELETE",
  });
  assert.equal(deleteByPresident.status, 405, "Campus DELETE must be denied with 405");
  const deleteRoot = await apiAs("universitypresident", "/api/campuses", {
    method: "DELETE",
  });
  assert.equal(deleteRoot.status, 405, "Root Campus DELETE must be denied with 405");
});

test("7. University President User Management access hides System Administrator accounts", async () => {
  const listRes = await apiAs("universitypresident", "/api/users?page=1&pageSize=100");
  assert.equal(listRes.status, 200);
  const users = listRes.data.users as Array<{ username: string; roles: Array<{ role: { name: string } }> }>;
  assert.ok(users.length > 0, "University President should see authorized university & Peace Forum users");
  assert.equal(
    users.some((u) => u.roles.some((r) => r.role.name === "System Administrator")),
    false,
    "System Administrator accounts must never be exposed in University President User Management",
  );

  const optionsRes = await apiAs("universitypresident", "/api/users/options");
  assert.equal(optionsRes.status, 200);
  const roles = optionsRes.data.roles as Array<{ name: string }>;
  assert.equal(
    roles.some((r) => r.name === "System Administrator"),
    false,
    "System Administrator role must not be exposed in University President role options",
  );
});

test("8. Audit log readable formatter & UI checks (no raw JSON, no segmentation, profile image lightbox)", () => {
  const roleChange = formatAuditEntry(
    "USER_ROLE_CHANGED",
    { previousRole: "Executive Member", newRole: "Secretary" },
    "User",
  );
  assert.equal(roleChange.category, "Role & Governance");
  assert.equal(roleChange.summary, "Account role changed from Executive Member to Secretary.");
  assert.ok(!roleChange.summary.includes("{") && !roleChange.summary.includes("}"));

  const campusCreated = formatAuditEntry(
    "CAMPUS_CREATED",
    { code: "MAIN", name: "Main Campus", id: "internal-uuid-123" },
    "Campus",
  );
  assert.equal(campusCreated.category, "Campus Management");
  assert.ok(!campusCreated.summary.includes("internal-uuid-123"));

  // Verify UI components meet continuous layout, renamed title, lightbox, and zero raw JSON criteria.
  const userManagementSrc = readFileSync(
    resolve(process.cwd(), "src/components/user-management.tsx"),
    "utf8",
  );
  assert.ok(!userManagementSrc.includes("sectionDefinitions"), "User Management segmentation must be removed");
  assert.ok(!userManagementSrc.includes("JSON.stringify(entry.detail)"), "No raw JSON audit rendering");

  const membersSrc = readFileSync(
    resolve(process.cwd(), "src/components/student-management.tsx"),
    "utf8",
  );
  assert.ok(membersSrc.includes("Peace Forum Members"), "Student Management must be renamed to Peace Forum Members");
  assert.ok(membersSrc.includes("Block") && membersSrc.includes("Dorm"), "Block and Dorm must be displayed");

  const photoSrc = readFileSync(
    resolve(process.cwd(), "src/components/profile-photo-image.tsx"),
    "utf8",
  );
  assert.ok(
    photoSrc.includes("profile-lightbox-backdrop") && photoSrc.includes("profile-lightbox-image"),
    "ProfilePhotoImage must support centered lightbox modal preview",
  );
});
