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

export type CallHistoryOutcome = "ACTIVE" | "COMPLETED" | "DECLINED" | "MISSED" | "ENDED";

export type CallHistoryEntry = {
  callId: string;
  conversationId: string;
  conversationType: "DIRECT" | "GROUP";
  conversationTitle: string;
  mode: CallMode;
  startedByUserId: string;
  startedByName: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  participantCount: number;
  joinedCount: number;
  outcome: CallHistoryOutcome;
};

export function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function callInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
