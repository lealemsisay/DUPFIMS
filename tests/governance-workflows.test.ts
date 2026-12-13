import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { after, before, test } from "node:test";

Reflect.set(process.env, "NODE_ENV", "test");
process.env.USE_MOCK_DB = "true";
process.env.SESSION_SECRET ??= "governance-workflow-test-session-secret-0123456789";
process.env.DEMO_ACTOR_PASSWORD ??= "TestPass123!";
process.env.DEMO_PRESIDENT_PASSWORD ??= "TestPass123!";
process.env.DEMO_ADMIN_PASSWORD ??= "TestPass123!";
process.env.DEMO_SECRETARY_PASSWORD ??= "TestPass123!";

let server: Server;
let baseUrl = "";

type PrismaModule = typeof import("../backend/prisma");
let prisma: PrismaModule["prisma"];

const cookies = new Map<string, string>();
const userIds = new Map<string, string>();

const ALL_MOCK_USERS = [
  "admin",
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
  "universitypresident",
  "universityvp",
  "chairman",
  "officestaff",
] as const;

async function loginAs(username: string, password = process.env.DEMO_ACTOR_PASSWORD!) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });
  const body = (await response.json().catch(() => null)) as
    | { ok?: boolean; redirectTo?: string; error?: string }
    | null;
  assert.equal(response.status, 200, `Login failed for ${username}: ${JSON.stringify(body)}`);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .find((value) => value.startsWith("dupfims_session="));
  assert.ok(cookie, `Session cookie missing for ${username}`);
  cookies.set(username, cookie);

  const profileRes = await fetch(`${baseUrl}/api/profile`, {
    headers: { origin: "http://localhost:3000", cookie },
  });
  const profileBody = (await profileRes.json().catch(() => null)) as
    | { profile?: { id: string } }
    | null;
  const userId = profileBody?.profile?.id;
  assert.ok(userId, `Profile userId missing for ${username}: ${JSON.stringify(profileBody)}`);
  userIds.set(username, userId);
  return { cookie, userId };
}

async function api(
  username: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
) {
  const cookie = cookies.get(username) ?? "";
  const response = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: {
      origin: "http://localhost:3000",
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const body = await response.json().catch(() => null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, body: body as any, headers: response.headers };
}

before(async () => {
  const prismaMod = await import("../backend/prisma");
  prisma = prismaMod.prisma;
  const { app } = await import("../backend/server");
  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolveListen) => listening.once("listening", resolveListen));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;

  for (const username of ALL_MOCK_USERS) {
    await loginAs(username);
  }
});

after(async () => {
  server?.close();
});

test("Peace Forum Members endpoint serves real active PF members with Block/Dorm, permission-gated contacts, and excludes System Administrator", async () => {
  const authorizedUsers = [
    "president",
    "vp",
    "secretary",
    "womenaffairs",
    "representative",
    "universitypresident",
  ];
  for (const actor of authorizedUsers) {
    const res = await api(actor, "/api/students/members");
    assert.equal(res.status, 200, `${actor} should view Peace Forum Members`);
    const members = res.body.members as Array<{
      id: string;
      username: string;
      fullName: string;
      position: string;
      roles: string[];
      campuses: Array<{ id: string; name: string; code: string; isPrimary: boolean }>;
      department: string | null;
      block: string | null;
      dormitory: string | null;
      email: string | null;
      phoneNumber: string | null;
      status: string;
    }>;
    assert.ok(members.length >= 10, `${actor} sees Peace Forum members`);
    assert.ok(
      members.every((m) => !m.roles.includes("System Administrator")),
      `${actor} must never see System Administrator in Peace Forum Members`,
    );
    const sec = members.find((m) => m.roles.includes("Secretary"));
    assert.ok(sec, "Secretary member row present");
    assert.ok(sec.block && sec.dormitory, "Member row includes Block and Dormitory");

    if (actor === "universitypresident") {
      assert.equal(res.body.canViewContacts, true);
      assert.ok(sec.email, "University President sees permitted email");
    } else {
      assert.equal(res.body.canViewContacts, false);
      const otherMember = members.find((m) => m.username !== actor)!;
      assert.equal(otherMember.email, null, `${actor} must not see hidden email for other members`);
      assert.equal(otherMember.phoneNumber, null, `${actor} must not see hidden phoneNumber for other members`);
    }
  }

  for (const deniedActor of ["admin", "officestaff", "universityvp", "chairman"]) {
    const res = await api(deniedActor, "/api/students/members");
    assert.equal(res.status, 403, `${deniedActor} should be denied Peace Forum Members`);
  }
});

test("University President only receives targeted notifications and not ordinary chat messages unless a recipient", async () => {
  const beforeNotifs = await api("universitypresident", "/api/notifications");
  assert.equal(beforeNotifs.status, 200);
  const initialCount = (beforeNotifs.body.notifications as Array<unknown>).length;

  // Send ordinary message between Secretary and Women Affairs
  const convoRes = await api("secretary", "/api/messaging/conversations", {
    method: "POST",
    body: {
      type: "DIRECT",
      participantIds: [userIds.get("womenaffairs")!],
    },
  });
  assert.ok([200, 201].includes(convoRes.status));
  const convoId = convoRes.body.conversation.id as string;

  const ordinaryMsg = await api("secretary", `/api/messaging/conversations/${convoId}/messages`, {
    method: "POST",
    body: { body: "Routine campus coordination note" },
  });
  assert.equal(ordinaryMsg.status, 201);

  const afterOrdinary = await api("universitypresident", "/api/notifications");
  assert.equal(
    (afterOrdinary.body.notifications as Array<unknown>).length,
    initialCount,
    "University President must not be notified for ordinary peer messages",
  );

  // Check sidebar unread message summary for womenaffairs WITHOUT marking read
  const unreadBefore = await api("womenaffairs", "/api/messaging/unread-summary");
  assert.equal(unreadBefore.status, 200);
  assert.ok(unreadBefore.body.unreadTotal >= 1);
  assert.equal(unreadBefore.body.items[0].senderName, "Peace Forum Secretary");
  assert.match(unreadBefore.body.items[0].preview, /Routine campus coordination note/);

  // Re-polling summary must keep unreadTotal untouched (not marked read on notification fetch)
  const unreadStill = await api("womenaffairs", "/api/messaging/unread-summary");
  assert.equal(unreadStill.body.unreadTotal, unreadBefore.body.unreadTotal);

  // Viewing the conversation marks read
  const markRead = await api("womenaffairs", `/api/messaging/conversations/${convoId}/read`, {
    method: "PATCH",
    body: {},
  });
  assert.equal(markRead.status, 200);

  const unreadAfter = await api("womenaffairs", "/api/messaging/unread-summary");
  assert.equal(unreadAfter.body.unreadTotal, 0);

  // Direct message TO University President does notify UP
  const directConvo = await api("president", "/api/messaging/conversations", {
    method: "POST",
    body: {
      type: "DIRECT",
      participantIds: [userIds.get("universitypresident")!],
    },
  });
  assert.ok([200, 201].includes(directConvo.status));
  const directMsg = await api(
    "president",
    `/api/messaging/conversations/${directConvo.body.conversation.id}/messages`,
    {
      method: "POST",
      body: { body: "Direct message to University President" },
    },
  );
  assert.equal(directMsg.status, 201);

  const afterDirect = await api("universitypresident", "/api/notifications");
  assert.ok(
    (afterDirect.body.notifications as Array<{ message: string | null }>).some((n) =>
      n.message?.includes("Direct message to University President"),
    ),
    "University President is notified when actually a message recipient",
  );
});

test("Disciplinary case forwarding notifies and grants access to University President only after forwarding", async () => {
  const beforeCases = await api("universitypresident", "/api/cases");
  assert.equal(beforeCases.status, 200);
  assert.equal((beforeCases.body.cases as Array<unknown>).length, 0);

  const pfCases = await api("president", "/api/cases");
  assert.equal(pfCases.status, 200);
  const firstCaseId = pfCases.body.cases[0].id as string;

  // Unauthorized actor cannot forward case
  assert.equal(
    (
      await api("universitypresident", `/api/cases/${firstCaseId}/forward`, {
        method: "POST",
        body: { reason: "Self escalation test" },
      })
    ).status,
    403,
  );

  // PF President forwards case to UP
  const fwd = await api("president", `/api/cases/${firstCaseId}/forward`, {
    method: "POST",
    body: { reason: "Requires institutional disciplinary oversight." },
  });
  assert.equal(fwd.status, 200);
  assert.ok(fwd.body.case.forwardedToPresidentAt);

  const afterCases = await api("universitypresident", "/api/cases");
  assert.equal((afterCases.body.cases as Array<{ id: string }>).length, 1);
  assert.equal(afterCases.body.cases[0].id, firstCaseId);

  const upNotifs = await api("universitypresident", "/api/notifications");
  assert.ok(
    (upNotifs.body.notifications as Array<{ title: string }>).some((n) =>
      n.title.includes("Disciplinary case forwarded"),
    ),
  );
});

test("Information Flow isolates internal submissions, notifies PF members only on submit, and enforces PF President forward + UP distribution excluding SA", async () => {
  const campusRes = await api("womenaffairs", "/api/information/options");
  assert.equal(campusRes.status, 200);
  const campusId = campusRes.body.campuses[0].id as string;

  // SA & PO Staff get 403
  assert.equal((await api("admin", "/api/information")).status, 403);
  assert.equal((await api("officestaff", "/api/information")).status, 403);

  // Submit new PF info as Women Affairs
  const created = await api("womenaffairs", "/api/information", {
    method: "POST",
    body: {
      title: "Dormitory Dialogue Brief",
      content: "Summary of campus peace roundtable outcomes.",
      category: "Early warning",
      priority: "HIGH",
      campusId,
    },
  });
  assert.equal(created.status, 201);
  const infoId = created.body.id as string;

  // UP, UVP, and Chairman must NOT see unforwarded submission
  for (const leadership of ["universitypresident", "universityvp", "chairman"]) {
    const list = await api(leadership, "/api/information");
    assert.equal(list.status, 200);
    assert.ok(
      !(list.body.items as Array<{ id: string }>).some((item) => item.id === infoId),
      `${leadership} must not see unforwarded submission`,
    );
    assert.equal((await api(leadership, `/api/information/${infoId}`)).status, 404);
  }

  // PF members DO see the submission and receive notifications; SA and UP/UVP do NOT
  assert.equal((await api("secretary", `/api/information/${infoId}`)).status, 200);
  assert.equal((await api("vp", `/api/information/${infoId}`)).status, 200);

  const adminNotifs = await prisma.notification.findMany({
    where: { recipientId: userIds.get("admin")! },
    select: { title: true, message: true },
  });
  assert.ok(
    !adminNotifs.some((n) => n.message?.includes("Dormitory Dialogue Brief")),
    "System Administrator must never be notified for new information",
  );
  const upNotifsBefore = await api("universitypresident", "/api/notifications");
  assert.ok(
    !(upNotifsBefore.body.notifications as Array<{ message: string | null }>).some((n) =>
      n.message?.includes("Dormitory Dialogue Brief"),
    ),
    "University President must not be notified before formal forwarding",
  );
  const secNotifs = await api("secretary", "/api/notifications");
  assert.ok(
    (secNotifs.body.notifications as Array<{ message: string | null }>).some((n) =>
      n.message?.includes("Dormitory Dialogue Brief"),
    ),
    "Secretary receives notification for new information submission",
  );

  // Only PF President can review & forward
  assert.equal(
    (
      await api("vp", `/api/information/${infoId}/review`, {
        method: "POST",
        body: { decision: "APPROVED", note: "Attempt by VP" },
      })
    ).status,
    403,
  );
  const reviewed = await api("president", `/api/information/${infoId}/review`, {
    method: "POST",
    body: { decision: "APPROVED", note: "Verified by Peace Forum President." },
  });
  assert.equal(reviewed.status, 200);

  assert.equal(
    (
      await api("vp", `/api/information/${infoId}/forward`, {
        method: "POST",
        body: { note: "VP unauthorized forward" },
      })
    ).status,
    403,
  );
  const forwarded = await api("president", `/api/information/${infoId}/forward`, {
    method: "POST",
    body: { note: "Forwarding verified brief to university leadership." },
  });
  assert.equal(forwarded.status, 200);
  assert.ok(forwarded.body.forwardedAt);

  // After forward: UP and Chairman see it, UVP still waits for UP approval & distribution
  assert.equal((await api("universitypresident", `/api/information/${infoId}`)).status, 200);
  assert.equal((await api("chairman", `/api/information/${infoId}`)).status, 200);
  assert.equal((await api("universityvp", `/api/information/${infoId}`)).status, 404);

  // Only UP can distribute; attempting to include System Administrator is rejected (400)
  assert.equal(
    (
      await api("president", `/api/information/${infoId}/distribute`, {
        method: "POST",
        body: { recipientIds: [userIds.get("universityvp")!], note: "Attempt by PF President" },
      })
    ).status,
    403,
  );

  assert.equal(
    (
      await api("universitypresident", `/api/information/${infoId}/distribute`, {
        method: "POST",
        body: { recipientIds: [userIds.get("admin")!], note: "Attempt to distribute to SA" },
      })
    ).status,
    400,
    "System Administrator cannot be selected as an Information Flow distribution recipient",
  );

  const distributed = await api("universitypresident", `/api/information/${infoId}/distribute`, {
    method: "POST",
    body: {
      recipientIds: [userIds.get("universityvp")!],
      note: "Approved for University Vice President action.",
    },
  });
  assert.equal(distributed.status, 200);
  assert.ok(distributed.body.presidentApprovedAt);
  const distributedIds = distributed.body.distributedToUserIds as string[];
  assert.ok(
    distributedIds.includes(userIds.get("universityvp")!),
    "Selected UVP receives distribution",
  );
  assert.ok(
    !distributedIds.includes(userIds.get("admin")!),
    "System Administrator is excluded from distribution recipients",
  );

  // Distributed UVP can now access it
  assert.equal((await api("universityvp", `/api/information/${infoId}`)).status, 200);
});

test("Account requests restrict creation to PF President / System Admin and split approval between Chairman (PF) and University President (UVP)", async () => {
  // PF VP, Secretary, Office Staff, Chairman, UP, UVP cannot POST /api/account-requests
  const optionsRes = await api("president", "/api/account-requests/options");
  assert.equal(optionsRes.status, 200);
  const pveRole = (optionsRes.body.roles as Array<{ id: string; name: string }>).find(
    (r) => r.name === "Peace Values Education",
  )!;
  const campusId = optionsRes.body.campuses[0].id as string;
  const unitId = (optionsRes.body.organizationalUnits as Array<{ id: string; name: string }>).find(
    (u) => u.name === "Peace Values Education",
  )!.id;

  for (const deniedRequester of ["vp", "secretary", "officestaff", "chairman", "universitypresident"]) {
    const attempt = await api(deniedRequester, "/api/account-requests", {
      method: "POST",
      body: {
        fullName: "Unauthorized Attempt",
        username: `unauth.${deniedRequester}`,
        email: `unauth.${deniedRequester}@du.edu.et`,
        password: "Secret99",
        roleId: pveRole.id,
        campusId,
        organizationalUnitId: unitId,
        mustChangePassword: true,
      },
    });
    assert.equal(attempt.status, 403, `${deniedRequester} must not create account requests`);
  }

  // PF President creates PF request -> Chairman approves; UP gets 403
  const pfReq = await api("president", "/api/account-requests", {
    method: "POST",
    body: {
      fullName: "New PF Coordinator",
      username: "pf.coord.new",
      email: "pf.coord.new@du.edu.et",
      password: "Secret99",
      roleId: pveRole.id,
      campusId,
      organizationalUnitId: unitId,
      mustChangePassword: true,
    },
  });
  assert.equal(pfReq.status, 201);
  const pfRequestId = pfReq.body.request.id as string;

  // UP cannot approve PF account
  assert.equal(
    (
      await api("universitypresident", `/api/account-requests/${pfRequestId}/decision`, {
        method: "POST",
        body: { decision: "APPROVED", reason: "UP should not approve PF role" },
      })
    ).status,
    403,
  );

  // Chairman returns with reason, PF President resubmits, Chairman approves
  const returned = await api("chairman", `/api/account-requests/${pfRequestId}/decision`, {
    method: "POST",
    body: { decision: "RETURNED_FOR_CORRECTION", reason: "Confirm coordinator full name." },
  });
  assert.equal(returned.status, 200);
  assert.equal(returned.body.request.status, "RETURNED_FOR_CORRECTION");

  const resubmitted = await api("president", `/api/account-requests/${pfRequestId}`, {
    method: "PUT",
    body: {
      fullName: "New PF Coordinator Verified",
      username: "pf.coord.new",
      email: "pf.coord.new@du.edu.et",
      password: "Secret99",
      roleId: pveRole.id,
      campusId,
      organizationalUnitId: unitId,
      mustChangePassword: true,
    },
  });
  assert.equal(resubmitted.status, 200);

  const approvedPf = await api("chairman", `/api/account-requests/${pfRequestId}/decision`, {
    method: "POST",
    body: { decision: "APPROVED", reason: "Verified and authorized." },
  });
  assert.equal(approvedPf.status, 200);
  assert.equal(approvedPf.body.request.status, "APPROVED");
  assert.equal(approvedPf.body.request.approvedUser.status, "ACTIVE");

  // UP did NOT receive notification for PF account approval
  const upNotifs = await api("universitypresident", "/api/notifications");
  assert.ok(
    !(upNotifs.body.notifications as Array<{ message: string | null }>).some((n) =>
      n.message?.includes("pf.coord.new"),
    ),
    "UP must not receive notifications for PF member approvals",
  );

  // System Admin creates University Vice President request -> UP approves; Chairman gets 403
  const adminOpts = await api("admin", "/api/account-requests/options");
  assert.equal(adminOpts.status, 200);
  const uvpRole = (adminOpts.body.roles as Array<{ id: string; name: string }>).find(
    (r) => r.name === "University Vice President",
  )!;
  const vacantPosition = (adminOpts.body.positions as Array<{ id: string; assignedUser: unknown }>).find(
    (p) => !p.assignedUser,
  )!;

  const uvpReq = await api("admin", "/api/users", {
    method: "POST",
    body: {
      fullName: "Second University VP",
      username: "universityvp.two",
      email: "universityvp.two@du.edu.et",
      phoneNumber: null,
      password: "Secret99",
      roleId: uvpRole.id,
      campusId: null,
      positionId: vacantPosition.id,
    },
  });
  assert.equal(uvpReq.status, 201);
  const uvpRequestId = uvpReq.body.request.id as string;

  // Chairman sees 403 trying to approve UVP
  assert.equal(
    (
      await api("chairman", `/api/account-requests/${uvpRequestId}/decision`, {
        method: "POST",
        body: { decision: "APPROVED", reason: "Chairman cannot approve UVP" },
      })
    ).status,
    403,
  );

  // UP approves UVP
  const approvedUvp = await api("universitypresident", `/api/account-requests/${uvpRequestId}/decision`, {
    method: "POST",
    body: { decision: "APPROVED", reason: "Approved by University President." },
  });
  assert.equal(approvedUvp.status, 200);
  assert.equal(approvedUvp.body.request.status, "APPROVED");
  assert.equal(approvedUvp.body.request.approvedUser.status, "ACTIVE");
});

test("Campus Management belongs solely to University President and backend strictly forbids DELETE", async () => {
  for (const deniedActor of ["admin", "president", "chairman", "secretary", "universityvp"]) {
    assert.equal((await api(deniedActor, "/api/campuses")).status, 403);
    assert.equal(
      (
        await api(deniedActor, "/api/campuses", {
          method: "POST",
          body: { code: "NOPE", name: "Denied Campus" },
        })
      ).status,
      403,
    );
  }

  const list = await api("universitypresident", "/api/campuses");
  assert.equal(list.status, 200);
  const created = await api("universitypresident", "/api/campuses", {
    method: "POST",
    body: { code: "DONICHA", name: "Donicha Campus" },
  });
  assert.equal(created.status, 201);
  const campusId = created.body.campus.id as string;

  const updated = await api("universitypresident", `/api/campuses/${campusId}`, {
    method: "PUT",
    body: { code: "DONICHA", name: "Donicha Main Extension" },
  });
  assert.equal(updated.status, 200);

  const deactivated = await api("universitypresident", `/api/campuses/${campusId}/status`, {
    method: "PATCH",
    body: { isActive: false },
  });
  assert.equal(deactivated.status, 200);
  assert.equal(deactivated.body.campus.isActive, false);

  const reactivated = await api("universitypresident", `/api/campuses/${campusId}/status`, {
    method: "PATCH",
    body: { isActive: true },
  });
  assert.equal(reactivated.status, 200);
  assert.equal(reactivated.body.campus.isActive, true);

  // DELETE forbidden for everyone including UP and SA
  for (const actor of ["universitypresident", "admin", "president"]) {
    const del = await api(actor, `/api/campuses/${campusId}`, { method: "DELETE" });
    assert.equal(del.status, 403, `DELETE campus denied for ${actor}`);
  }
});

test("University President can manage non-System-Administrator users, change roles/status with notifications, and never expose SA accounts", async () => {
  const list = await api("universitypresident", "/api/users?pageSize=100");
  assert.equal(list.status, 200);
  const users = list.body.users as Array<{
    id: string;
    username: string;
    roles: Array<{ role: { id: string; name: string } }>;
  }>;
  assert.ok(
    !users.some((u) => u.roles.some((r) => r.role.name === "System Administrator")),
    "University President User Management list excludes System Administrator",
  );

  // UP cannot view SA details or mutate SA or Peace Forum President
  assert.equal((await api("universitypresident", `/api/users/${userIds.get("admin")!}`)).status, 404);
  assert.equal(
    (
      await api("universitypresident", `/api/users/${userIds.get("president")!}/status`, {
        method: "PATCH",
        body: { status: "SUSPENDED" },
      })
    ).status,
    403,
  );

  // UP changes Peace Values role -> Women Affairs? Or suspends & reactivates Media user -> notifies UP
  const mediaId = userIds.get("media")!;
  const suspended = await api("universitypresident", `/api/users/${mediaId}/status`, {
    method: "PATCH",
    body: { status: "SUSPENDED" },
  });
  assert.equal(suspended.status, 200);

  const reactivated = await api("universitypresident", `/api/users/${mediaId}/status`, {
    method: "PATCH",
    body: { status: "ACTIVE" },
  });
  assert.equal(reactivated.status, 200);

  // UP changes role of pf.coord.new -> President's Office Staff (no exclusive unit issue)
  const opts = await api("universitypresident", "/api/users/options");
  const poStaffRole = (opts.body.roles as Array<{ id: string; name: string }>).find(
    (r) => r.name === "President's Office Staff",
  )!;
  const targetUser = users.find((u) => u.username === "earlywarning")!;
  const roleChanged = await api("universitypresident", `/api/users/${targetUser.id}/role`, {
    method: "PATCH",
    body: {
      roleId: poStaffRole.id,
      confirm: true,
      reason: "Governance reassignment approved by President.",
    },
  });
  assert.equal(roleChanged.status, 200);

  const upNotifs = await api("universitypresident", "/api/notifications");
  const titles = (upNotifs.body.notifications as Array<{ title: string }>).map((n) => n.title);
  assert.ok(titles.some((t) => t.toLowerCase().includes("role")), "UP notified on role change");
  assert.ok(titles.some((t) => t.toLowerCase().includes("suspend")), "UP notified on account suspension");
});

test("Audit formatter translates raw technical records without exposing JSON and segmented tabs are removed", async () => {
  const { formatAuditEvent } = await import("../src/lib/audit-formatter");

  const roleEvent = formatAuditEvent({
    action: "USER_ROLE_CHANGED",
    entityType: "User",
    detail: {
      previousRole: "Executive Member",
      newRole: "Secretary",
      reason: "Annual leadership update",
    },
  });
  assert.equal(roleEvent.category, "Roles & Permissions");
  assert.ok(roleEvent.summary.includes("Executive Member") && roleEvent.summary.includes("Secretary"));
  assert.equal(roleEvent.changes[0]?.field, "Role");
  assert.equal(roleEvent.changes[0]?.from, "Executive Member");
  assert.equal(roleEvent.changes[0]?.to, "Secretary");
  assert.ok(!roleEvent.summary.includes("{"));

  const genericEvent = formatAuditEvent({
    action: "CASE_UPDATED",
    entityType: "DisciplinaryCase",
    detail: {
      changes: {
        status: { before: "UNDER_REVIEW", after: "RESOLVED" },
        location: { before: "Main Hall", after: "Peace Forum Office" },
      },
      reason: "Mediation agreement signed.",
    },
  });
  assert.equal(genericEvent.changes.length, 2);
  assert.ok(!genericEvent.summary.includes("{"));

  // Check UI source contracts: zero segmented tabs, lightbox & sidebar notifications present
  const notificationsUi = readFileSync(
    resolve(process.cwd(), "src/components/notifications-workspace.tsx"),
    "utf8",
  );
  assert.ok(!notificationsUi.includes("segmented-tabs"));
  assert.ok(!notificationsUi.includes('role="tablist"'));

  const auditUi = readFileSync(
    resolve(process.cwd(), "src/components/audit-logs-workspace.tsx"),
    "utf8",
  );
  assert.ok(!auditUi.includes("JSON.stringify"));

  const lightboxUi = readFileSync(
    resolve(process.cwd(), "src/components/profile-image-preview.tsx"),
    "utf8",
  );
  const globalsCss = readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8");
  assert.match(lightboxUi, /profile-lightbox-img/);
  assert.match(lightboxUi, /Escape/);
  assert.match(globalsCss, /\.profile-lightbox-img[\s\S]*object-fit:\s*contain/);
});
