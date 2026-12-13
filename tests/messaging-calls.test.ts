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

test("permissions policy, metadata, and messaging UI expose video and audio calls cleanly", () => {
  const nextConfig = readFileSync(resolve(process.cwd(), "next.config.ts"), "utf8");
  const metadata = JSON.parse(readFileSync(resolve(process.cwd(), "metadata.json"), "utf8")) as {
    requestFramePermissions?: string[];
  };
  const workspace = readFileSync(
    resolve(process.cwd(), "src/components/messages-workspace.tsx"),
    "utf8",
  );
  const shell = readFileSync(resolve(process.cwd(), "src/components/dashboard-shell.tsx"), "utf8");

  assert.match(nextConfig, /camera=\(self\),\s*microphone=\(self\)/);
  assert.deepEqual(metadata.requestFramePermissions, ["camera", "microphone"]);
  assert.match(workspace, /Start audio call/);
  assert.match(workspace, /Start video call/);
  assert.match(workspace, /MessagingCallStage/);
  assert.match(shell, /GlobalCallAlert/);
});
