import { randomUUID } from "node:crypto";
import type { Response } from "express";
import type { CallHistoryEntry, CallHistoryOutcome } from "../../src/lib/call-types";
import { prisma } from "../prisma";
import {
  MessagingError,
  canSendMessages,
  loadConversationForUser,
  serializeParticipant,
  type MessagingPermissionSet,
} from "./messaging-service";

export type CallMode = "AUDIO" | "VIDEO";
export type CallParticipantStatus = "RINGING" | "JOINED" | "DECLINED" | "LEFT";
export type WebRtcSignalKind = "offer" | "answer" | "ice-candidate";

export type CallParticipantState = {
  userId: string;
  fullName: string;
  username: string;
  roles: string[];
  hasPhoto: boolean;
  status: CallParticipantStatus;
  audioEnabled: boolean;
  videoEnabled: boolean;
  joinedAt: string | null;
  updatedAt: string;
};

export type CallSessionState = {
  id: string;
  conversationId: string;
  conversationType: "DIRECT" | "GROUP";
  conversationTitle: string;
  mode: CallMode;
  startedByUserId: string;
  startedByName: string;
  startedAt: string;
  participants: CallParticipantState[];
};

export type CallSignalEvent = {
  seq: number;
  callId: string;
  conversationId: string;
  fromUserId: string;
  toUserId: string;
  kind: WebRtcSignalKind;
  payload: Record<string, unknown>;
  createdAt: string;
};

type InternalCallSession = {
  id: string;
  conversationId: string;
  conversationType: "DIRECT" | "GROUP";
  rawTitle: string | null;
  mode: CallMode;
  startedByUserId: string;
  startedByName: string;
  startedAt: string;
  startedAtMs: number;
  participants: Map<string, CallParticipantState>;
  everJoinedIds: Set<string>;
  signalSeq: number;
  recentSignals: CallSignalEvent[];
};

type CallStore = {
  calls: Map<string, InternalCallSession>;
  callIdByConversation: Map<string, string>;
  subscribers: Map<string, Set<Response>>;
};

const globalStoreHost = globalThis as typeof globalThis & {
  __dupfimsCallStore?: CallStore;
};

function getStore(): CallStore {
  if (!globalStoreHost.__dupfimsCallStore) {
    globalStoreHost.__dupfimsCallStore = {
      calls: new Map(),
      callIdByConversation: new Map(),
      subscribers: new Map(),
    };
  }
  return globalStoreHost.__dupfimsCallStore;
}

export function resetCallStoreForTests() {
  const store = getStore();
  for (const responses of store.subscribers.values()) {
    for (const response of responses) {
      try {
        response.end();
      } catch {
        // ignore closed streams
      }
    }
  }
  store.calls.clear();
  store.callIdByConversation.clear();
  store.subscribers.clear();
}

function resolveConversationDisplayTitle(
  session: InternalCallSession,
  viewerId: string,
) {
  if (session.conversationType === "GROUP") {
    return session.rawTitle ?? "Group conversation";
  }
  for (const participant of session.participants.values()) {
    if (participant.userId !== viewerId) {
      return participant.fullName;
    }
  }
  return "Direct conversation";
}

function serializeCallForUser(
  session: InternalCallSession,
  viewerId: string,
): CallSessionState {
  return {
    id: session.id,
    conversationId: session.conversationId,
    conversationType: session.conversationType,
    conversationTitle: resolveConversationDisplayTitle(session, viewerId),
    mode: session.mode,
    startedByUserId: session.startedByUserId,
    startedByName: session.startedByName,
    startedAt: session.startedAt,
    participants: Array.from(session.participants.values()).map((participant) => ({
      ...participant,
      roles: [...participant.roles],
    })),
  };
}

function sendSseEvent(
  response: Response,
  eventName: string,
  payload: unknown,
) {
  if (response.writableEnded) return;
  try {
    response.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
  } catch {
    // Broken connections are cleaned up via close listeners
  }
}

function broadcastToUser(
  userId: string,
  eventName: string,
  payload: unknown,
) {
  const subscribers = getStore().subscribers.get(userId);
  if (!subscribers || subscribers.size === 0) return;
  for (const response of subscribers) {
    sendSseEvent(response, eventName, payload);
  }
}

function broadcastCallUpdate(session: InternalCallSession, eventName: "call.started" | "call.updated") {
  for (const participant of session.participants.values()) {
    broadcastToUser(participant.userId, eventName, {
      call: serializeCallForUser(session, participant.userId),
    });
  }
}

async function recordCallAudit(
  actorId: string,
  action: "CALL_STARTED" | "CALL_ENDED",
  session: InternalCallSession,
  extraDetail?: Record<string, unknown>,
) {
  try {
    await prisma.auditLog.create({
      data: {
        actorId,
        action,
        entityType: "Conversation",
        entityId: session.conversationId,
        detail: {
          callId: session.id,
          callMode: session.mode,
          conversationType: session.conversationType,
          participantCount: session.participants.size,
          joinedCount: session.everJoinedIds.size,
          startedByUserId: session.startedByUserId,
          startedByName: session.startedByName,
          startedAt: session.startedAt,
          ...extraDetail,
        },
      },
    });
  } catch {
    // Audit persistence failure should never disrupt live signaling state
  }
}

async function endCallSession(
  session: InternalCallSession,
  actorId: string,
  reason: "ENDED" | "DECLINED" | "NO_PARTICIPANTS",
) {
  const store = getStore();
  if (!store.calls.has(session.id)) return;
  store.calls.delete(session.id);
  if (store.callIdByConversation.get(session.conversationId) === session.id) {
    store.callIdByConversation.delete(session.conversationId);
  }
  const endedAt = new Date().toISOString();
  const durationSeconds = Math.max(
    0,
    Math.round((Date.now() - session.startedAtMs) / 1000),
  );
  for (const participant of session.participants.values()) {
    broadcastToUser(participant.userId, "call.ended", {
      callId: session.id,
      conversationId: session.conversationId,
      reason,
      durationSeconds,
    });
  }
  await recordCallAudit(actorId, "CALL_ENDED", session, {
    reason,
    durationSeconds,
    endedAt,
  });
}

function shouldAutoEndCall(session: InternalCallSession): "DECLINED" | "NO_PARTICIPANTS" | null {
  let joinedCount = 0;
  let ringingCount = 0;
  for (const participant of session.participants.values()) {
    if (participant.status === "JOINED") joinedCount += 1;
    else if (participant.status === "RINGING") ringingCount += 1;
  }

  if (joinedCount === 0) {
    return "NO_PARTICIPANTS";
  }

  if (session.conversationType === "DIRECT" && ringingCount === 0 && joinedCount < 2) {
    const hasDeclined = Array.from(session.participants.values()).some(
      (participant) => participant.status === "DECLINED",
    );
    return hasDeclined ? "DECLINED" : "NO_PARTICIPANTS";
  }

  if (session.conversationType === "GROUP" && joinedCount === 1 && ringingCount === 0) {
    const hasDeclined = Array.from(session.participants.values()).some(
      (participant) => participant.status === "DECLINED",
    );
    return hasDeclined ? "DECLINED" : "NO_PARTICIPANTS";
  }

  return null;
}

function loadActiveCallForParticipant(callId: string, userId: string): InternalCallSession {
  const session = getStore().calls.get(callId);
  if (!session || !session.participants.has(userId)) {
    throw new MessagingError(
      "This call has ended or is no longer available.",
      404,
      "CALL_NOT_FOUND",
    );
  }
  return session;
}

export function getActiveCallsForUser(userId: string): CallSessionState[] {
  const results: CallSessionState[] = [];
  for (const session of getStore().calls.values()) {
    const membership = session.participants.get(userId);
    if (!membership) continue;
    // Users who already explicitly declined or left should not keep getting
    // prompted for a direct call, though in an active group call they can still
    // rejoin from the conversation header if it remains ongoing.
    if (
      session.conversationType === "DIRECT" &&
      (membership.status === "DECLINED" || membership.status === "LEFT")
    ) {
      continue;
    }
    results.push(serializeCallForUser(session, userId));
  }
  return results.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function startOrJoinConversationCall(
  actorId: string,
  permissions: MessagingPermissionSet,
  conversationId: string,
  input: {
    mode: CallMode;
    audioEnabled?: boolean;
    videoEnabled?: boolean;
  },
) {
  const conversation = await loadConversationForUser(conversationId, actorId);
  const store = getStore();
  const existingCallId = store.callIdByConversation.get(conversationId);
  if (existingCallId) {
    const existingSession = store.calls.get(existingCallId);
    if (existingSession && existingSession.participants.has(actorId)) {
      const joined = await joinCall(actorId, existingSession.id, {
        audioEnabled: input.audioEnabled,
        videoEnabled: input.videoEnabled,
      });
      return {
        ...joined,
        existing: true,
      };
    }
  }

  if (!canSendMessages(permissions)) {
    throw new MessagingError(
      "You are not authorized to start calls in this conversation.",
      403,
      "MESSAGES_FORBIDDEN",
    );
  }

  const serializedParticipants = conversation.participants.map(serializeParticipant);
  if (serializedParticipants.length < 2) {
    throw new MessagingError(
      "Add at least one other participant before starting a call.",
      400,
      "CALL_REQUIRES_PARTICIPANTS",
    );
  }

  const starter = serializedParticipants.find((item) => item.userId === actorId);
  const now = new Date().toISOString();
  const session: InternalCallSession = {
    id: randomUUID(),
    conversationId: conversation.id,
    conversationType: conversation.type,
    rawTitle: conversation.title,
    mode: input.mode,
    startedByUserId: actorId,
    startedByName: starter?.fullName ?? "Caller",
    startedAt: now,
    startedAtMs: Date.now(),
    participants: new Map(),
    everJoinedIds: new Set([actorId]),
    signalSeq: 0,
    recentSignals: [],
  };

  for (const participant of serializedParticipants) {
    const isStarter = participant.userId === actorId;
    session.participants.set(participant.userId, {
      userId: participant.userId,
      fullName: participant.fullName,
      username: participant.username,
      roles: participant.roles,
      hasPhoto: participant.hasPhoto,
      status: isStarter ? "JOINED" : "RINGING",
      audioEnabled: isStarter ? (input.audioEnabled ?? true) : true,
      videoEnabled: isStarter
        ? (input.videoEnabled ?? input.mode === "VIDEO")
        : input.mode === "VIDEO",
      joinedAt: isStarter ? now : null,
      updatedAt: now,
    });
  }

  store.calls.set(session.id, session);
  store.callIdByConversation.set(conversation.id, session.id);

  await recordCallAudit(actorId, "CALL_STARTED", session);
  broadcastCallUpdate(session, "call.started");

  return {
    call: serializeCallForUser(session, actorId),
    existing: false,
  };
}

export async function joinCall(
  userId: string,
  callId: string,
  input?: {
    audioEnabled?: boolean;
    videoEnabled?: boolean;
  },
) {
  const session = loadActiveCallForParticipant(callId, userId);
  const participant = session.participants.get(userId)!;
  const now = new Date().toISOString();

  participant.status = "JOINED";
  participant.joinedAt = participant.joinedAt ?? now;
  participant.updatedAt = now;
  session.everJoinedIds.add(userId);
  if (typeof input?.audioEnabled === "boolean") {
    participant.audioEnabled = input.audioEnabled;
  }
  if (typeof input?.videoEnabled === "boolean") {
    participant.videoEnabled = input.videoEnabled;
  } else if (session.mode === "AUDIO" && participant.joinedAt === now) {
    participant.videoEnabled = false;
  }

  broadcastCallUpdate(session, "call.updated");
  return {
    call: serializeCallForUser(session, userId),
  };
}

export async function declineCall(userId: string, callId: string) {
  const session = loadActiveCallForParticipant(callId, userId);
  const participant = session.participants.get(userId)!;
  if (participant.status === "JOINED") {
    return leaveCall(userId, callId);
  }
  participant.status = "DECLINED";
  participant.updatedAt = new Date().toISOString();

  const endReason = shouldAutoEndCall(session);
  if (endReason) {
    await endCallSession(session, userId, endReason);
    return { ended: true, call: null };
  }

  broadcastCallUpdate(session, "call.updated");
  return {
    ended: false,
    call: serializeCallForUser(session, userId),
  };
}

export async function leaveCall(userId: string, callId: string) {
  const session = loadActiveCallForParticipant(callId, userId);
  const participant = session.participants.get(userId)!;
  participant.status = "LEFT";
  participant.updatedAt = new Date().toISOString();

  const endReason = shouldAutoEndCall(session);
  if (endReason) {
    await endCallSession(session, userId, endReason);
    return { ended: true, call: null };
  }

  broadcastCallUpdate(session, "call.updated");
  return {
    ended: false,
    call: serializeCallForUser(session, userId),
  };
}

export async function updateCallMediaState(
  userId: string,
  callId: string,
  patch: {
    audioEnabled?: boolean;
    videoEnabled?: boolean;
  },
) {
  const session = loadActiveCallForParticipant(callId, userId);
  const participant = session.participants.get(userId)!;
  if (participant.status !== "JOINED") {
    throw new MessagingError(
      "Join the call before changing microphone or camera settings.",
      409,
      "CALL_NOT_JOINED",
    );
  }
  if (typeof patch.audioEnabled === "boolean") {
    participant.audioEnabled = patch.audioEnabled;
  }
  if (typeof patch.videoEnabled === "boolean") {
    participant.videoEnabled = patch.videoEnabled;
  }
  participant.updatedAt = new Date().toISOString();

  broadcastCallUpdate(session, "call.updated");
  return {
    call: serializeCallForUser(session, userId),
  };
}

export async function relayWebRtcSignal(
  fromUserId: string,
  callId: string,
  input: {
    toUserId: string;
    kind: WebRtcSignalKind;
    payload: Record<string, unknown>;
  },
) {
  const session = loadActiveCallForParticipant(callId, fromUserId);
  if (input.toUserId === fromUserId) {
    throw new MessagingError("Cannot send call signal to yourself.", 400, "INVALID_SIGNAL_TARGET");
  }
  const sender = session.participants.get(fromUserId);
  const recipient = session.participants.get(input.toUserId);
  if (!sender || sender.status !== "JOINED") {
    throw new MessagingError("Join the call before sending WebRTC signals.", 409, "CALL_NOT_JOINED");
  }
  if (!recipient || recipient.status !== "JOINED") {
    throw new MessagingError("The target participant is not currently in this call.", 409, "TARGET_NOT_JOINED");
  }

  const event: CallSignalEvent = {
    seq: ++session.signalSeq,
    callId: session.id,
    conversationId: session.conversationId,
    fromUserId,
    toUserId: input.toUserId,
    kind: input.kind,
    payload: input.payload,
    createdAt: new Date().toISOString(),
  };

  session.recentSignals.push(event);
  if (session.recentSignals.length > 250) {
    session.recentSignals.splice(0, session.recentSignals.length - 250);
  }

  broadcastToUser(input.toUserId, "call.signal", event);
  return { ok: true, seq: event.seq };
}

export function getSignalsForUser(userId: string, callId: string, afterSeq = 0) {
  const session = loadActiveCallForParticipant(callId, userId);
  const participant = session.participants.get(userId);
  if (!participant || participant.status !== "JOINED") {
    return { signals: [] as CallSignalEvent[], latestSeq: session.signalSeq };
  }
  const signals = session.recentSignals.filter(
    (event) => event.toUserId === userId && event.seq > afterSeq,
  );
  return { signals, latestSeq: session.signalSeq };
}

export function subscribeToCallEvents(userId: string, response: Response) {
  response.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  response.setHeader("Cache-Control", "no-cache, no-transform");
  response.setHeader("Connection", "keep-alive");
  response.setHeader("X-Accel-Buffering", "no");
  if (typeof response.flushHeaders === "function") {
    response.flushHeaders();
  }

  const store = getStore();
  let userStreams = store.subscribers.get(userId);
  if (!userStreams) {
    userStreams = new Set();
    store.subscribers.set(userId, userStreams);
  }
  userStreams.add(response);

  sendSseEvent(response, "call.snapshot", {
    calls: getActiveCallsForUser(userId),
  });

  const keepalive = setInterval(() => {
    if (response.writableEnded) return;
    try {
      response.write(": keepalive\n\n");
    } catch {
      // Ignore write error; close handler removes stream
    }
  }, 20_000);

  const cleanup = () => {
    clearInterval(keepalive);
    const active = store.subscribers.get(userId);
    if (!active) return;
    active.delete(response);
    if (active.size === 0) {
      store.subscribers.delete(userId);
    }
  };

  response.on("close", cleanup);
  response.on("error", cleanup);
  return cleanup;
}

export async function listCallHistoryForConversations(
  conversations: Array<{
    id: string;
    type: "DIRECT" | "GROUP";
    displayName: string;
  }>,
): Promise<CallHistoryEntry[]> {
  if (conversations.length === 0) return [];
  const convById = new Map(conversations.map((conversation) => [conversation.id, conversation]));

  const logs = await prisma.auditLog.findMany({
    where: {
      entityType: "Conversation",
      entityId: { in: conversations.map((conversation) => conversation.id) },
      action: { in: ["CALL_STARTED", "CALL_ENDED"] },
    },
    include: {
      actor: { select: { id: true, fullName: true } },
    },
    orderBy: { createdAt: "asc" },
    take: 500,
  });

  const entriesByCallId = new Map<string, CallHistoryEntry>();

  for (const log of logs) {
    if (!log.entityId) continue;
    const conv = convById.get(log.entityId);
    if (!conv) continue;

    const detail =
      log.detail && typeof log.detail === "object" && !Array.isArray(log.detail)
        ? (log.detail as Record<string, unknown>)
        : {};
    const callId = typeof detail.callId === "string" ? detail.callId : log.id;
    const mode = detail.callMode === "VIDEO" ? "VIDEO" : "AUDIO";
    const participantCount =
      typeof detail.participantCount === "number" ? detail.participantCount : 2;
    const joinedCount =
      typeof detail.joinedCount === "number" ? detail.joinedCount : 1;
    const startedByUserId =
      typeof detail.startedByUserId === "string"
        ? detail.startedByUserId
        : (log.actorId ?? "");
    const startedByName =
      typeof detail.startedByName === "string"
        ? detail.startedByName
        : (log.actor?.fullName ?? "Member");
    const startedAt =
      typeof detail.startedAt === "string"
        ? detail.startedAt
        : log.createdAt.toISOString();

    const existing = entriesByCallId.get(callId);
    if (log.action === "CALL_STARTED") {
      entriesByCallId.set(callId, {
        callId,
        conversationId: conv.id,
        conversationType: conv.type,
        conversationTitle: conv.displayName,
        mode,
        startedByUserId,
        startedByName,
        startedAt,
        endedAt: existing?.endedAt ?? null,
        durationSeconds: existing?.durationSeconds ?? 0,
        participantCount,
        joinedCount: existing ? Math.max(existing.joinedCount, joinedCount) : joinedCount,
        outcome: existing?.outcome ?? "ENDED",
      });
    } else if (log.action === "CALL_ENDED") {
      const reason = typeof detail.reason === "string" ? detail.reason : "ENDED";
      const durationSeconds =
        typeof detail.durationSeconds === "number" ? Math.max(0, detail.durationSeconds) : 0;
      const endedAt =
        typeof detail.endedAt === "string"
          ? detail.endedAt
          : log.createdAt.toISOString();
      const outcome: CallHistoryOutcome =
        joinedCount >= 2 ? "COMPLETED" : reason === "DECLINED" ? "DECLINED" : "MISSED";

      entriesByCallId.set(callId, {
        callId,
        conversationId: conv.id,
        conversationType: conv.type,
        conversationTitle: conv.displayName,
        mode,
        startedByUserId: existing?.startedByUserId || startedByUserId,
        startedByName:
          existing?.startedByName ||
          (typeof detail.startedByName === "string" ? detail.startedByName : startedByName),
        startedAt: existing?.startedAt || startedAt,
        endedAt,
        durationSeconds,
        participantCount,
        joinedCount,
        outcome,
      });
    }
  }

  // Merge active in-progress calls so live duration & status show up immediately.
  for (const session of getStore().calls.values()) {
    const conv = convById.get(session.conversationId);
    if (!conv) continue;
    entriesByCallId.set(session.id, {
      callId: session.id,
      conversationId: conv.id,
      conversationType: conv.type,
      conversationTitle: conv.displayName,
      mode: session.mode,
      startedByUserId: session.startedByUserId,
      startedByName: session.startedByName,
      startedAt: session.startedAt,
      endedAt: null,
      durationSeconds: Math.max(0, Math.round((Date.now() - session.startedAtMs) / 1000)),
      participantCount: session.participants.size,
      joinedCount: session.everJoinedIds.size,
      outcome: "ACTIVE",
    });
  }

  return Array.from(entriesByCallId.values()).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
}
