"use client";

import { Phone, PhoneIncoming, PhoneOff, Video } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { CallSessionState } from "@/lib/call-types";

export function GlobalCallAlert({
  currentUserId,
  enabled,
}: {
  currentUserId: string;
  enabled: boolean;
}) {
  const [incomingCalls, setIncomingCalls] = useState<CallSessionState[]>([]);
  const [busyCallId, setBusyCallId] = useState<string | null>(null);
  const router = useRouter();

  const filterRinging = useCallback(
    (calls: CallSessionState[]) =>
      calls.filter((call) =>
        call.participants.some(
          (participant) =>
            participant.userId === currentUserId && participant.status === "RINGING",
        ),
      ),
    [currentUserId],
  );

  const syncCalls = useCallback(async () => {
    if (!enabled || !currentUserId) return;
    try {
      const response = await fetch("/api/messaging/calls/active", {
        credentials: "include",
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json()) as { calls?: CallSessionState[] };
      setIncomingCalls(filterRinging(data.calls ?? []));
    } catch {
      // Ignore transient network errors
    }
  }, [currentUserId, enabled, filterRinging]);

  useEffect(() => {
    if (!enabled || !currentUserId) return;
    const initial = window.setTimeout(() => void syncCalls(), 0);
    const source = new EventSource("/api/messaging/calls/stream", {
      withCredentials: true,
    });

    const onSnapshot = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data) as { calls?: CallSessionState[] };
        setIncomingCalls(filterRinging(data.calls ?? []));
      } catch {
        // ignore malformed frame
      }
    };

    const onCallUpdate = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data) as { call?: CallSessionState };
        const updated = data.call;
        if (!updated) return;
        const isRinging = updated.participants.some(
          (participant) =>
            participant.userId === currentUserId && participant.status === "RINGING",
        );
        setIncomingCalls((current) => {
          const without = current.filter((item) => item.id !== updated.id);
          return isRinging ? [updated, ...without] : without;
        });
      } catch {
        // ignore malformed frame
      }
    };

    const onCallEnded = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data) as { callId?: string };
        if (!data.callId) return;
        setIncomingCalls((current) => current.filter((item) => item.id !== data.callId));
      } catch {
        // ignore malformed frame
      }
    };

    source.addEventListener("call.snapshot", onSnapshot as EventListener);
    source.addEventListener("call.started", onCallUpdate as EventListener);
    source.addEventListener("call.updated", onCallUpdate as EventListener);
    source.addEventListener("call.ended", onCallEnded as EventListener);

    const interval = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void syncCalls();
    }, 6000);

    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
      source.close();
    };
  }, [currentUserId, enabled, filterRinging, syncCalls]);

  async function decline(callId: string) {
    setBusyCallId(callId);
    try {
      await fetch(`/api/messaging/calls/${callId}/decline`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      setIncomingCalls((current) => current.filter((item) => item.id !== callId));
    } finally {
      setBusyCallId(null);
    }
  }

  function answer(call: CallSessionState) {
    setIncomingCalls((current) => current.filter((item) => item.id !== call.id));
    router.push(
      `/dashboard/messages?conversation=${encodeURIComponent(call.conversationId)}&acceptCall=${encodeURIComponent(call.id)}`,
    );
  }

  if (!enabled || incomingCalls.length === 0) return null;

  return (
    <div className="global-call-alert-stack" role="region" aria-label="Incoming call notifications">
      {incomingCalls.map((call) => (
        <div
          key={call.id}
          className="global-call-alert-card"
          role="alertdialog"
          aria-label={`Incoming ${call.mode.toLowerCase()} call from ${call.startedByName}`}
        >
          <div className="global-call-alert-head">
            <span className="call-incoming-icon" aria-hidden="true">
              {call.mode === "VIDEO" ? <Video size={17} /> : <PhoneIncoming size={17} />}
            </span>
            <div className="global-call-alert-copy">
              <strong>{call.startedByName}</strong>
              <span>
                Incoming {call.mode === "VIDEO" ? "video" : "audio"} call ·{" "}
                {call.conversationType === "GROUP"
                  ? call.conversationTitle
                  : "Direct message"}
              </span>
            </div>
          </div>
          <div className="global-call-alert-actions">
            <button
              type="button"
              className="user-primary-button call-accept-button"
              disabled={busyCallId === call.id}
              onClick={() => answer(call)}
            >
              {call.mode === "VIDEO" ? (
                <Video size={14} aria-hidden="true" />
              ) : (
                <Phone size={14} aria-hidden="true" />
              )}
              Accept
            </button>
            <button
              type="button"
              className="user-secondary-button is-destructive"
              disabled={busyCallId === call.id}
              onClick={() => void decline(call.id)}
            >
              <PhoneOff size={14} aria-hidden="true" />
              Decline
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
