import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import test, { after, before, beforeEach } from "node:test";

process.env.USE_MOCK_DB = "true";
Reflect.set(process.env, "NODE_ENV", "test");
process.env.DEMO_ACTOR_PASSWORD = "TestPassword123!";
process.env.DEMO_PRESIDENT_PASSWORD = "TestPassword123!";
process.env.DEMO_ADMIN_PASSWORD = "TestPassword123!";
process.env.DEMO_SECRETARY_PASSWORD = "TestPassword123!";

let server: Server;
let baseUrl = "";
const cookiesByUsername = new Map<string, string>();
let resetCallsFn: () => void = () => {};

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
  assert.equal(response.status, 200, `Login for ${username} failed with ${response.status}`);
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie, `Expected session cookie for ${username}`);
  const cookie = setCookie.split(";")[0]!;
  cookiesByUsername.set(username, cookie);
  return cookie;
}

async function apiAs<T = Record<string, unknown>>(
  username: string,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; data: T }> {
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
  const data = ((await response.json().catch(() => ({}))) ?? {}) as T;
  return { status: response.status, data };
}

before(async () => {
  const [{ app }, { resetCallStoreForTests }] = await Promise.all([
    import("../backend/server"),
    import("../backend/messaging/call-service"),
  ]);
  resetCallsFn = resetCallStoreForTests;
  await new Promise<void>((resolveStart) => {
    server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolveStart();
    });
  });
});

beforeEach(() => {
  resetCallsFn();
});

after(async () => {
  resetCallsFn();
  if (server) {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test("direct message supports audio and video calls, signaling, media toggle, and clean hangup", async () => {
  const recipientsRes = await apiAs<{ recipients: Array<{ id: string; username: string }> }>(
    "president",
    "/api/messaging/recipients",
  );
  assert.equal(recipientsRes.status, 200);
  const secretary = recipientsRes.data.recipients.find((item) => item.username === "secretary");
  const vp = recipientsRes.data.recipients.find((item) => item.username === "vp");
  assert.ok(secretary && vp, "Expected secretary and vp recipients");

  const convRes = await apiAs<{ conversation: { id: string } }>(
    "president",
    "/api/messaging/conversations",
    {
      method: "POST",
      body: JSON.stringify({
        type: "DIRECT",
        participantIds: [secretary.id],
      }),
    },
  );
  assert.equal(convRes.status, 201);
  const conversationId = convRes.data.conversation.id;

  // Start a direct VIDEO call as president
  const startRes = await apiAs<{
    call: {
      id: string;
      conversationId: string;
      conversationType: string;
      mode: string;
      participants: Array<{ userId: string; status: string; audioEnabled: boolean; videoEnabled: boolean }>;
    };
    existing: boolean;
  }>("president", `/api/messaging/conversations/${conversationId}/calls`, {
    method: "POST",
    body: JSON.stringify({ mode: "VIDEO", audioEnabled: true, videoEnabled: true }),
  });
  assert.equal(startRes.status, 201);
  assert.equal(startRes.data.existing, false);
  assert.equal(startRes.data.call.mode, "VIDEO");
  assert.equal(startRes.data.call.conversationType, "DIRECT");

  const callId = startRes.data.call.id;
  const presidentState = startRes.data.call.participants.find((p) => p.userId !== secretary.id);
  const secretaryRinging = startRes.data.call.participants.find((p) => p.userId === secretary.id);
  assert.equal(presidentState?.status, "JOINED");
  assert.equal(secretaryRinging?.status, "RINGING");

  // Non-participant (vp) cannot see, join, or signal this direct call
  const vpActive = await apiAs<{ calls: unknown[] }>("vp", "/api/messaging/calls/active");
  assert.equal(vpActive.data.calls.length, 0);
  const vpJoin = await apiAs("vp", `/api/messaging/calls/${callId}/join`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(vpJoin.status, 404);

  // System Administrator cannot access messaging calls
  const adminCall = await apiAs("admin", "/api/messaging/calls/active");
  assert.equal(adminCall.status, 403);

  // Secretary sees incoming call and joins
  const secActive = await apiAs<{ calls: Array<{ id: string; conversationTitle: string }> }>(
    "secretary",
    "/api/messaging/calls/active",
  );
  assert.equal(secActive.data.calls.length, 1);
  assert.equal(secActive.data.calls[0]?.id, callId);

  const joinRes = await apiAs<{
    call: { participants: Array<{ userId: string; status: string }> };
  }>("secretary", `/api/messaging/calls/${callId}/join`, {
    method: "POST",
    body: JSON.stringify({ audioEnabled: true, videoEnabled: true }),
  });
  assert.equal(joinRes.status, 200);
  assert.equal(
    joinRes.data.call.participants.every((participant) => participant.status === "JOINED"),
    true,
  );

  // WebRTC SDP offer/answer + ICE exchange between joined peers
  const presidentId = presidentState!.userId;
  const offerRes = await apiAs<{ ok: boolean; seq: number }>(
    "president",
    `/api/messaging/calls/${callId}/signal`,
    {
      method: "POST",
      body: JSON.stringify({
        toUserId: secretary.id,
        kind: "offer",
        payload: { sdp: { type: "offer", sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n" } },
      }),
    },
  );
  assert.equal(offerRes.status, 200);
  assert.equal(offerRes.data.ok, true);

  const secSignals = await apiAs<{ signals: Array<{ seq: number; kind: string; fromUserId: string }> }>(
    "secretary",
    `/api/messaging/calls/${callId}/signals?afterSeq=0`,
  );
  assert.equal(secSignals.status, 200);
  assert.equal(secSignals.data.signals.length, 1);
  assert.equal(secSignals.data.signals[0]?.kind, "offer");
  assert.equal(secSignals.data.signals[0]?.fromUserId, presidentId);

  // Secretary toggles camera off
  const mediaRes = await apiAs<{
    call: { participants: Array<{ userId: string; videoEnabled: boolean }> };
  }>("secretary", `/api/messaging/calls/${callId}/media`, {
    method: "PATCH",
    body: JSON.stringify({ videoEnabled: false }),
  });
  assert.equal(mediaRes.status, 200);
  assert.equal(
    mediaRes.data.call.participants.find((p) => p.userId === secretary.id)?.videoEnabled,
    false,
  );

  // When one participant leaves a direct call, the direct call ends automatically
  const leaveRes = await apiAs<{ ended: boolean }>(
    "secretary",
    `/api/messaging/calls/${callId}/leave`,
    { method: "POST", body: JSON.stringify({}) },
  );
  assert.equal(leaveRes.status, 200);
  assert.equal(leaveRes.data.ended, true);

  const remaining = await apiAs<{ calls: unknown[] }>(
    "president",
    "/api/messaging/calls/active",
  );
  assert.equal(remaining.data.calls.length, 0);
});

test("group message audio/video calls survive individual declines and continue until fewer than two stay active", async () => {
  const recipientsRes = await apiAs<{ recipients: Array<{ id: string; username: string }> }>(
    "president",
    "/api/messaging/recipients",
  );
  const secretary = recipientsRes.data.recipients.find((item) => item.username === "secretary")!;
  const vp = recipientsRes.data.recipients.find((item) => item.username === "vp")!;
  const rep = recipientsRes.data.recipients.find((item) => item.username === "representative")!;

  const groupRes = await apiAs<{ conversation: { id: string } }>(
    "president",
    "/api/messaging/conversations",
    {
      method: "POST",
      body: JSON.stringify({
        type: "GROUP",
        title: "Peace Forum Audio/Video Briefing",
        participantIds: [secretary.id, vp.id, rep.id],
      }),
    },
  );
  assert.equal(groupRes.status, 201);
  const conversationId = groupRes.data.conversation.id;

  // Start a GROUP AUDIO call as president
  const startRes = await apiAs<{
    call: { id: string; conversationType: string; mode: string; participants: Array<{ userId: string; status: string }> };
  }>("president", `/api/messaging/conversations/${conversationId}/calls`, {
    method: "POST",
    body: JSON.stringify({ mode: "AUDIO" }),
  });
  assert.equal(startRes.status, 201);
  assert.equal(startRes.data.call.conversationType, "GROUP");
  assert.equal(startRes.data.call.mode, "AUDIO");
  const callId = startRes.data.call.id;

  // One group member declines — call MUST remain active for others
  const declineRes = await apiAs<{ ended: boolean }>(
    "representative",
    `/api/messaging/calls/${callId}/decline`,
    { method: "POST", body: JSON.stringify({}) },
  );
  assert.equal(declineRes.status, 200);
  assert.equal(declineRes.data.ended, false);

  // Two more members join
  const vpJoin = await apiAs("vp", `/api/messaging/calls/${callId}/join`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(vpJoin.status, 200);
  const secJoin = await apiAs("secretary", `/api/messaging/calls/${callId}/join`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(secJoin.status, 200);

  // One joined member leaves — call stays alive with president + secretary
  const vpLeave = await apiAs<{ ended: boolean }>(
    "vp",
    `/api/messaging/calls/${callId}/leave`,
    { method: "POST", body: JSON.stringify({}) },
  );
  assert.equal(vpLeave.status, 200);
  assert.equal(vpLeave.data.ended, false);

  // Next member leaves -> only 1 joined and 0 ringing -> call ends cleanly
  const secLeave = await apiAs<{ ended: boolean }>(
    "secretary",
    `/api/messaging/calls/${callId}/leave`,
    { method: "POST", body: JSON.stringify({}) },
  );
  assert.equal(secLeave.status, 200);
  assert.equal(secLeave.data.ended, true);
});

test("SSE call stream sets streaming headers and pushes initial snapshot", async () => {
  const cookie = await loginAs("president");
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/api/messaging/calls/stream`, {
    headers: { Cookie: cookie },
    signal: controller.signal,
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  const reader = response.body?.getReader();
  assert.ok(reader);
  const chunk = await reader.read();
  const text = new TextDecoder().decode(chunk.value);
  assert.match(text, /event: call\.snapshot/);
  controller.abort();
});

test("permissions policy, metadata, pre-call device permission prompt, and group member visibility controls are wired cleanly", () => {
  const nextConfig = readFileSync(resolve(process.cwd(), "next.config.ts"), "utf8");
  const metadata = JSON.parse(readFileSync(resolve(process.cwd(), "metadata.json"), "utf8")) as {
    requestFramePermissions?: string[];
  };
  const workspace = readFileSync(
    resolve(process.cwd(), "src/components/messages-workspace.tsx"),
    "utf8",
  );
  const callDock = readFileSync(
    resolve(process.cwd(), "src/components/messaging-call-dock.tsx"),
    "utf8",
  );
  const shell = readFileSync(resolve(process.cwd(), "src/components/dashboard-shell.tsx"), "utf8");

  assert.match(nextConfig, /camera=\(self\),\s*microphone=\(self\)/);
  assert.deepEqual(metadata.requestFramePermissions, ["camera", "microphone"]);
  assert.match(workspace, /Start audio call/);
  assert.match(workspace, /Start video call/);
  assert.match(workspace, /MessagingCallStage/);
  assert.match(workspace, /CallPermissionDialog/);
  assert.match(workspace, /Visible to members/);
  assert.match(workspace, /Visible to group members/);
  assert.match(callDock, /queryDevicePermission/);
  assert.match(callDock, /requestMediaWithFeedback/);
  assert.match(callDock, /Camera & Microphone Permission/);
  assert.match(callDock, /Join listen-only/);
  assert.match(shell, /GlobalCallAlert/);
});

test("group chat enforces and updates member visibility permissions per group", async () => {
  const recipientsRes = await apiAs<{ recipients: Array<{ id: string; username: string }> }>(
    "president",
    "/api/messaging/recipients",
  );
  assert.equal(recipientsRes.status, 200);
  const secretary = recipientsRes.data.recipients.find((item) => item.username === "secretary")!;
  const vp = recipientsRes.data.recipients.find((item) => item.username === "vp")!;

  // Create a direct conversation to verify group-only guard on permissions
  const directRes = await apiAs<{ conversation: { id: string } }>(
    "president",
    "/api/messaging/conversations",
    {
      method: "POST",
      body: JSON.stringify({
        type: "DIRECT",
        participantIds: [secretary.id],
      }),
    },
  );
  assert.equal(directRes.status, 201);
  const directPermRes = await apiAs(
    "president",
    `/api/messaging/conversations/${directRes.data.conversation.id}/permissions`,
    {
      method: "PATCH",
      body: JSON.stringify({ membersVisibleToMembers: false }),
    },
  );
  assert.equal(directPermRes.status, 400);

  // Create a GROUP conversation with members hidden from regular members initially
  const groupRes = await apiAs<{
    conversation: {
      id: string;
      membersVisibleToMembers: boolean;
      canViewMembers: boolean;
      canManageGroupPermissions: boolean;
      memberCount: number;
      participants: Array<{ userId: string }>;
    };
  }>("president", "/api/messaging/conversations", {
    method: "POST",
    body: JSON.stringify({
      type: "GROUP",
      title: "Restricted Roster Group",
      participantIds: [secretary.id, vp.id],
      membersVisibleToMembers: false,
    }),
  });
  assert.equal(groupRes.status, 201);
  const groupId = groupRes.data.conversation.id;
  assert.equal(groupRes.data.conversation.membersVisibleToMembers, false);
  assert.equal(groupRes.data.conversation.canViewMembers, true);
  assert.equal(groupRes.data.conversation.canManageGroupPermissions, true);
  assert.equal(groupRes.data.conversation.memberCount, 3);
  assert.equal(groupRes.data.conversation.participants.length, 3);

  // Non-admin member sees restricted roster (only self) and cannot inspect peers or change permission
  const secThreadHidden = await apiAs<{
    membersVisibleToMembers: boolean;
    canViewMembers: boolean;
    canManageGroupPermissions: boolean;
    memberCount: number;
    participants: Array<{ userId: string }>;
  }>("secretary", `/api/messaging/conversations/${groupId}`);
  assert.equal(secThreadHidden.status, 200);
  assert.equal(secThreadHidden.data.membersVisibleToMembers, false);
  assert.equal(secThreadHidden.data.canViewMembers, false);
  assert.equal(secThreadHidden.data.canManageGroupPermissions, false);
  assert.equal(secThreadHidden.data.memberCount, 3);
  assert.equal(secThreadHidden.data.participants.length, 1);
  assert.equal(secThreadHidden.data.participants[0]?.userId, secretary.id);

  const nonAdminToggle = await apiAs(
    "secretary",
    `/api/messaging/conversations/${groupId}/permissions`,
    {
      method: "PATCH",
      body: JSON.stringify({ membersVisibleToMembers: true }),
    },
  );
  assert.equal(nonAdminToggle.status, 403);

  // Group admin enables member visibility for everyone
  const adminToggle = await apiAs<{
    ok: boolean;
    membersVisibleToMembers: boolean;
    canViewMembers: boolean;
    participants: Array<{ userId: string }>;
  }>("president", `/api/messaging/conversations/${groupId}/permissions`, {
    method: "PATCH",
    body: JSON.stringify({ membersVisibleToMembers: true }),
  });
  assert.equal(adminToggle.status, 200);
  assert.equal(adminToggle.data.ok, true);
  assert.equal(adminToggle.data.membersVisibleToMembers, true);

  // Non-admin member now sees the full participant list in thread and list
  const secThreadVisible = await apiAs<{
    membersVisibleToMembers: boolean;
    canViewMembers: boolean;
    memberCount: number;
    participants: Array<{ userId: string }>;
  }>("secretary", `/api/messaging/conversations/${groupId}`);
  assert.equal(secThreadVisible.status, 200);
  assert.equal(secThreadVisible.data.membersVisibleToMembers, true);
  assert.equal(secThreadVisible.data.canViewMembers, true);
  assert.equal(secThreadVisible.data.memberCount, 3);
  assert.equal(secThreadVisible.data.participants.length, 3);
});

test("messaging history records direct/group chats along with audio and video call records", async () => {
  const recipientsRes = await apiAs<{ recipients: Array<{ id: string; username: string }> }>(
    "president",
    "/api/messaging/recipients",
  );
  const secretary = recipientsRes.data.recipients.find((item) => item.username === "secretary")!;

  const convRes = await apiAs<{ conversation: { id: string } }>(
    "president",
    "/api/messaging/conversations",
    {
      method: "POST",
      body: JSON.stringify({
        type: "DIRECT",
        participantIds: [secretary.id],
      }),
    },
  );
  const conversationId = convRes.data.conversation.id;

  // Send a chat message so chat history has message count + preview
  const msgRes = await apiAs("president", `/api/messaging/conversations/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({ body: "History check message" }),
  });
  assert.equal(msgRes.status, 201);

  // Run an audio call and have secretary join then leave so outcome is COMPLETED
  const startAudio = await apiAs<{ call: { id: string } }>(
    "president",
    `/api/messaging/conversations/${conversationId}/calls`,
    {
      method: "POST",
      body: JSON.stringify({ mode: "AUDIO" }),
    },
  );
  assert.equal(startAudio.status, 201);
  await apiAs("secretary", `/api/messaging/calls/${startAudio.data.call.id}/join`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  await apiAs("secretary", `/api/messaging/calls/${startAudio.data.call.id}/leave`, {
    method: "POST",
    body: JSON.stringify({}),
  });

  // Run a video call where secretary declines so outcome is DECLINED
  const startVideo = await apiAs<{ call: { id: string } }>(
    "president",
    `/api/messaging/conversations/${conversationId}/calls`,
    {
      method: "POST",
      body: JSON.stringify({ mode: "VIDEO" }),
    },
  );
  assert.equal(startVideo.status, 201);
  await apiAs("secretary", `/api/messaging/calls/${startVideo.data.call.id}/decline`, {
    method: "POST",
    body: JSON.stringify({}),
  });

  // Conversation thread includes chronological callHistory entries
  const threadRes = await apiAs<{
    callHistory: Array<{ callId: string; mode: string; outcome: string }>;
  }>("president", `/api/messaging/conversations/${conversationId}`);
  assert.equal(threadRes.status, 200);
  assert.ok(
    threadRes.data.callHistory.some(
      (entry) => entry.callId === startAudio.data.call.id && entry.mode === "AUDIO" && entry.outcome === "COMPLETED",
    ),
  );
  assert.ok(
    threadRes.data.callHistory.some(
      (entry) => entry.callId === startVideo.data.call.id && entry.mode === "VIDEO" && entry.outcome === "DECLINED",
    ),
  );

  // Global /api/messaging/history exposes chat + audio + video records for participants only
  const historyRes = await apiAs<{
    chats: Array<{ conversationId: string; messageCount: number; callCount: number }>;
    calls: Array<{ callId: string; mode: string; outcome: string }>;
    summary: { totalChats: number; totalMessages: number; audioCalls: number; videoCalls: number };
  }>("secretary", "/api/messaging/history");
  assert.equal(historyRes.status, 200);
  const matchingChat = historyRes.data.chats.find((c) => c.conversationId === conversationId);
  assert.ok(matchingChat);
  assert.ok(matchingChat.messageCount >= 1);
  assert.ok(matchingChat.callCount >= 2);
  assert.ok(historyRes.data.calls.some((c) => c.callId === startAudio.data.call.id));
  assert.ok(historyRes.data.calls.some((c) => c.callId === startVideo.data.call.id));
  assert.ok(historyRes.data.summary.audioCalls >= 1);
  assert.ok(historyRes.data.summary.videoCalls >= 1);

  // Uninvolved user (vp) does not see private direct conversation calls in their history
  const vpHistory = await apiAs<{
    calls: Array<{ callId: string }>;
  }>("vp", "/api/messaging/history");
  assert.equal(vpHistory.status, 200);
  assert.equal(
    vpHistory.data.calls.some((c) => c.callId === startAudio.data.call.id),
    false,
  );
});


