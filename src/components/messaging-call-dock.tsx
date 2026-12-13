"use client";

import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  Users,
  Video,
  VideoOff,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProfilePhotoImage } from "./profile-photo-image";
import {
  callInitials,
  formatCallDuration,
  type CallMode,
  type CallParticipantState,
  type CallSessionState,
  type CallSignalEvent,
  type WebRtcSignalKind,
} from "@/lib/call-types";

type PeerEntry = {
  pc: RTCPeerConnection;
  remoteStream: MediaStream;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingCandidates: RTCIceCandidateInit[];
};

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

async function callApiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const data = (await response.json().catch(() => null)) as
    | (T & { error?: string })
    | null;
  if (!response.ok) {
    throw new Error(data?.error ?? "The call request could not be completed.");
  }
  if (!data) {
    throw new Error("The server returned an invalid call response.");
  }
  return data;
}

function stopMediaStream(stream: MediaStream | null) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped tracks
    }
  }
}

async function acquireCallMedia(wantVideo: boolean): Promise<{
  stream: MediaStream | null;
  audioEnabled: boolean;
  videoEnabled: boolean;
  notice?: string;
}> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return {
      stream: null,
      audioEnabled: false,
      videoEnabled: false,
      notice:
        "Camera and microphone APIs are unavailable on this connection. Joined in listen-only mode.",
    };
  }

  if (wantVideo) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: "user",
        },
      });
      return {
        stream,
        audioEnabled: stream.getAudioTracks().length > 0,
        videoEnabled: stream.getVideoTracks().length > 0,
      };
    } catch {
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: false,
        });
        return {
          stream: audioOnly,
          audioEnabled: audioOnly.getAudioTracks().length > 0,
          videoEnabled: false,
          notice: "Camera unavailable or denied — connected with audio only.",
        };
      } catch {
        return {
          stream: null,
          audioEnabled: false,
          videoEnabled: false,
          notice:
            "Microphone and camera permissions were not granted — joined in listen-only mode.",
        };
      }
    }
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
    return {
      stream,
      audioEnabled: stream.getAudioTracks().length > 0,
      videoEnabled: false,
    };
  } catch {
    return {
      stream: null,
      audioEnabled: false,
      videoEnabled: false,
      notice: "Microphone unavailable or denied — joined in listen-only mode.",
    };
  }
}

export function useMessagingCalls({
  currentUserId,
  onOpenConversation,
  onError,
}: {
  currentUserId: string;
  onOpenConversation?: (conversationId: string) => void;
  onError?: (message: string) => void;
}) {
  const [calls, setCalls] = useState<CallSessionState[]>([]);
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [peerStates, setPeerStates] = useState<Record<string, RTCPeerConnectionState>>({});
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(false);
  const [callBusy, setCallBusy] = useState(false);
  const [callNotice, setCallNotice] = useState<string>();
  const [callMinimized, setCallMinimized] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const activeCallIdRef = useRef<string | null>(null);
  const callsRef = useRef<CallSessionState[]>([]);
  const lastSignalSeqRef = useRef(0);
  const seenSignalSeqsRef = useRef<Set<number>>(new Set());

  const activeCall = useMemo(
    () => calls.find((call) => call.id === activeCallId) ?? null,
    [calls, activeCallId],
  );

  const incomingCalls = useMemo(
    () =>
      calls.filter((call) => {
        if (call.id === activeCallId) return false;
        const self = call.participants.find((participant) => participant.userId === currentUserId);
        return self?.status === "RINGING";
      }),
    [calls, activeCallId, currentUserId],
  );

  useEffect(() => {
    callsRef.current = calls;
  }, [calls]);

  useEffect(() => {
    activeCallIdRef.current = activeCallId;
  }, [activeCallId]);

  const cleanupPeerResources = useCallback(() => {
    for (const entry of peersRef.current.values()) {
      try {
        entry.pc.close();
      } catch {
        // Ignore close errors
      }
    }
    peersRef.current.clear();
    setRemoteStreams({});
    setPeerStates({});
    stopMediaStream(localStreamRef.current);
    localStreamRef.current = null;
    setLocalStream(null);
    lastSignalSeqRef.current = 0;
    seenSignalSeqsRef.current.clear();
  }, []);

  const upsertCallInState = useCallback((nextCall: CallSessionState) => {
    setCalls((current) => {
      const index = current.findIndex((item) => item.id === nextCall.id);
      if (index === -1) return [nextCall, ...current];
      const clone = [...current];
      clone[index] = nextCall;
      return clone;
    });
  }, []);

  const removeCallFromState = useCallback(
    (callId: string) => {
      setCalls((current) => current.filter((item) => item.id !== callId));
      if (activeCallIdRef.current === callId) {
        activeCallIdRef.current = null;
        setActiveCallId(null);
        setCallMinimized(false);
        setElapsedSeconds(0);
        cleanupPeerResources();
      }
    },
    [cleanupPeerResources],
  );

  const sendSignal = useCallback(
    async (
      callId: string,
      toUserId: string,
      kind: WebRtcSignalKind,
      payload: Record<string, unknown>,
    ) => {
      try {
        await callApiJson(`/api/messaging/calls/${callId}/signal`, {
          method: "POST",
          body: JSON.stringify({ toUserId, kind, payload }),
        });
      } catch {
        // Transient signaling failure will be recovered via ICE restart or leave
      }
    },
    [],
  );

  const ensurePeerEntry = useCallback(
    (callId: string, remoteUserId: string): PeerEntry => {
      const existing = peersRef.current.get(remoteUserId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const remoteStream = new MediaStream();
      const entry: PeerEntry = {
        pc,
        remoteStream,
        makingOffer: false,
        ignoreOffer: false,
        isSettingRemoteAnswerPending: false,
        pendingCandidates: [],
      };
      peersRef.current.set(remoteUserId, entry);

      const stream = localStreamRef.current;
      if (stream) {
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }
      } else {
        // Listen-only participant still needs recvonly transceivers to negotiate SDP.
        pc.addTransceiver("audio", { direction: "recvonly" });
        const call = callsRef.current.find((item) => item.id === callId);
        if (call?.mode === "VIDEO") {
          pc.addTransceiver("video", { direction: "recvonly" });
        }
      }

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const candidateJson = event.candidate.toJSON();
        void sendSignal(callId, remoteUserId, "ice-candidate", {
          candidate: candidateJson,
        });
      };

      pc.ontrack = (event) => {
        const sourceStream = event.streams[0];
        if (sourceStream) {
          for (const track of sourceStream.getTracks()) {
            const alreadyPresent = entry.remoteStream
              .getTracks()
              .some((existingTrack) => existingTrack.id === track.id);
            if (!alreadyPresent) {
              entry.remoteStream.addTrack(track);
            }
          }
        } else {
          const alreadyPresent = entry.remoteStream
            .getTracks()
            .some((existingTrack) => existingTrack.id === event.track.id);
          if (!alreadyPresent) {
            entry.remoteStream.addTrack(event.track);
          }
        }
        setRemoteStreams((current) => ({
          ...current,
          [remoteUserId]: new MediaStream(entry.remoteStream.getTracks()),
        }));
      };

      pc.onconnectionstatechange = () => {
        setPeerStates((current) => ({
          ...current,
          [remoteUserId]: pc.connectionState,
        }));
        if (
          pc.connectionState === "failed" &&
          currentUserId < remoteUserId &&
          typeof pc.restartIce === "function"
        ) {
          pc.restartIce();
        }
      };

      pc.onnegotiationneeded = async () => {
        // On initial unnegotiated connection, only the lexicographically smaller
        // user ID initiates the offer so simultaneous group joins never collide.
        const initialJoin =
          pc.signalingState === "stable" &&
          !pc.currentLocalDescription &&
          !pc.currentRemoteDescription;
        if (initialJoin && currentUserId > remoteUserId) {
          return;
        }
        try {
          entry.makingOffer = true;
          await pc.setLocalDescription();
          if (pc.localDescription) {
            await sendSignal(callId, remoteUserId, "offer", {
              sdp: pc.localDescription.toJSON(),
            });
          }
        } catch {
          // Glare or closed peer handled cleanly
        } finally {
          entry.makingOffer = false;
        }
      };

      return entry;
    },
    [currentUserId, sendSignal],
  );

  const handleIncomingSignal = useCallback(
    async (signal: CallSignalEvent) => {
      if (signal.callId !== activeCallIdRef.current) return;
      if (signal.toUserId !== currentUserId) return;
      if (seenSignalSeqsRef.current.has(signal.seq)) return;
      seenSignalSeqsRef.current.add(signal.seq);
      if (signal.seq > lastSignalSeqRef.current) {
        lastSignalSeqRef.current = signal.seq;
      }

      const entry = ensurePeerEntry(signal.callId, signal.fromUserId);
      const { pc } = entry;
      const polite = currentUserId > signal.fromUserId;

      try {
        if (signal.kind === "offer" || signal.kind === "answer") {
          const rawSdp = signal.payload.sdp as RTCSessionDescriptionInit | undefined;
          if (!rawSdp || !rawSdp.type) return;

          const readyForOffer =
            !entry.makingOffer &&
            (pc.signalingState === "stable" || entry.isSettingRemoteAnswerPending);
          const offerCollision = signal.kind === "offer" && !readyForOffer;
          entry.ignoreOffer = !polite && offerCollision;
          if (entry.ignoreOffer) return;

          entry.isSettingRemoteAnswerPending = signal.kind === "answer";
          await pc.setRemoteDescription(new RTCSessionDescription(rawSdp));
          entry.isSettingRemoteAnswerPending = false;

          while (entry.pendingCandidates.length > 0) {
            const queued = entry.pendingCandidates.shift();
            if (queued) {
              await pc.addIceCandidate(new RTCIceCandidate(queued)).catch(() => undefined);
            }
          }

          if (signal.kind === "offer") {
            await pc.setLocalDescription();
            if (pc.localDescription) {
              await sendSignal(signal.callId, signal.fromUserId, "answer", {
                sdp: pc.localDescription.toJSON(),
              });
            }
          }
          return;
        }

        if (signal.kind === "ice-candidate") {
          const candidate = signal.payload.candidate as RTCIceCandidateInit | undefined;
          if (!candidate) return;
          if (!pc.remoteDescription) {
            entry.pendingCandidates.push(candidate);
            return;
          }
          try {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
          } catch (error) {
            if (!entry.ignoreOffer) throw error;
          }
        }
      } catch {
        entry.isSettingRemoteAnswerPending = false;
      }
    },
    [currentUserId, ensurePeerEntry, sendSignal],
  );

  // Sync peer connections whenever the active call participant list changes.
  useEffect(() => {
    if (!activeCall) return;
    const joinedOtherIds = new Set(
      activeCall.participants
        .filter(
          (participant) =>
            participant.userId !== currentUserId && participant.status === "JOINED",
        )
        .map((participant) => participant.userId),
    );

    for (const [remoteUserId, entry] of peersRef.current.entries()) {
      if (!joinedOtherIds.has(remoteUserId)) {
        try {
          entry.pc.close();
        } catch {
          // ignore
        }
        peersRef.current.delete(remoteUserId);
        setRemoteStreams((current) => {
          if (!(remoteUserId in current)) return current;
          const clone = { ...current };
          delete clone[remoteUserId];
          return clone;
        });
        setPeerStates((current) => {
          if (!(remoteUserId in current)) return current;
          const clone = { ...current };
          delete clone[remoteUserId];
          return clone;
        });
      }
    }

    for (const remoteUserId of joinedOtherIds) {
      ensurePeerEntry(activeCall.id, remoteUserId);
    }
  }, [activeCall, currentUserId, ensurePeerEntry]);

  // Subtle Web Audio chime while at least one call is ringing for this user.
  useEffect(() => {
    if (incomingCalls.length === 0) return;
    let audioCtx: AudioContext | null = null;
    const playTone = () => {
      try {
        const AudioContextCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioContextCtor) return;
        if (!audioCtx) audioCtx = new AudioContextCtor();
        if (audioCtx.state === "suspended") {
          void audioCtx.resume().catch(() => undefined);
        }
        const now = audioCtx.currentTime;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.16);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.055, now + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.44);
      } catch {
        // Browser autoplay blocked before gesture — visual alert remains visible
      }
    };
    playTone();
    const timer = window.setInterval(playTone, 2800);
    return () => {
      window.clearInterval(timer);
      if (audioCtx) {
        void audioCtx.close().catch(() => undefined);
      }
    };
  }, [incomingCalls.length]);

  // Active call duration clock in seconds.
  useEffect(() => {
    if (!activeCall) return;
    const startedMs = new Date(activeCall.startedAt).getTime();
    const syncClock = () => {
      const next = Number.isFinite(startedMs)
        ? Math.max(0, Math.floor((Date.now() - startedMs) / 1000))
        : 0;
      setElapsedSeconds(next);
    };
    const initial = window.setTimeout(syncClock, 0);
    const interval = window.setInterval(syncClock, 1000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [activeCall]);

  const syncActiveCalls = useCallback(async () => {
    try {
      const data = await callApiJson<{ calls: CallSessionState[] }>(
        "/api/messaging/calls/active",
      );
      setCalls(data.calls);
      const currentActive = activeCallIdRef.current;
      if (currentActive && !data.calls.some((call) => call.id === currentActive)) {
        activeCallIdRef.current = null;
        setActiveCallId(null);
        setCallMinimized(false);
        setElapsedSeconds(0);
        cleanupPeerResources();
      }
      if (currentActive) {
        const sigData = await callApiJson<{ signals: CallSignalEvent[] }>(
          `/api/messaging/calls/${currentActive}/signals?afterSeq=${lastSignalSeqRef.current}`,
        ).catch(() => null);
        if (sigData?.signals?.length) {
          for (const signal of sigData.signals) {
            await handleIncomingSignal(signal);
          }
        }
      }
    } catch {
      // Ignore transient polling failures
    }
  }, [cleanupPeerResources, handleIncomingSignal]);

  // Subscribe to SSE signaling stream + resilient active-call sync.
  useEffect(() => {
    const initialTimer = window.setTimeout(() => void syncActiveCalls(), 0);
    const source = new EventSource("/api/messaging/calls/stream", {
      withCredentials: true,
    });

    const onSnapshot = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as { calls: CallSessionState[] };
        setCalls(payload.calls ?? []);
        const currentActive = activeCallIdRef.current;
        if (
          currentActive &&
          !(payload.calls ?? []).some((call) => call.id === currentActive)
        ) {
          activeCallIdRef.current = null;
          setActiveCallId(null);
          setCallMinimized(false);
          setElapsedSeconds(0);
          cleanupPeerResources();
        }
      } catch {
        // ignore malformed frame
      }
    };

    const onCallUpdate = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as { call: CallSessionState };
        if (payload.call) upsertCallInState(payload.call);
      } catch {
        // ignore malformed frame
      }
    };

    const onCallEnded = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as { callId?: string; reason?: string };
        if (payload.callId) {
          if (payload.callId === activeCallIdRef.current && payload.reason === "DECLINED") {
            setCallNotice("The call was declined.");
          }
          removeCallFromState(payload.callId);
        }
      } catch {
        // ignore malformed frame
      }
    };

    const onSignal = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as CallSignalEvent;
        void handleIncomingSignal(payload);
      } catch {
        // ignore malformed frame
      }
    };

    source.addEventListener("call.snapshot", onSnapshot as EventListener);
    source.addEventListener("call.started", onCallUpdate as EventListener);
    source.addEventListener("call.updated", onCallUpdate as EventListener);
    source.addEventListener("call.ended", onCallEnded as EventListener);
    source.addEventListener("call.signal", onSignal as EventListener);

    const backupInterval = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void syncActiveCalls();
    }, 3500);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(backupInterval);
      source.close();
    };
  }, [
    cleanupPeerResources,
    handleIncomingSignal,
    removeCallFromState,
    syncActiveCalls,
    upsertCallInState,
  ]);

  // Clean up camera/mic + leave active call if component unmounts or tab closes.
  useEffect(() => {
    const handleUnload = () => {
      const currentCallId = activeCallIdRef.current;
      stopMediaStream(localStreamRef.current);
      if (currentCallId) {
        try {
          void fetch(`/api/messaging/calls/${currentCallId}/leave`, {
            method: "POST",
            credentials: "include",
            keepalive: true,
            headers: { "Content-Type": "application/json" },
            body: "{}",
          });
        } catch {
          // ignore unload errors
        }
      }
    };
    window.addEventListener("beforeunload", handleUnload);
    return () => {
      window.removeEventListener("beforeunload", handleUnload);
      cleanupPeerResources();
    };
  }, [cleanupPeerResources]);

  const leaveActiveCall = useCallback(async () => {
    const callId = activeCallIdRef.current;
    activeCallIdRef.current = null;
    setActiveCallId(null);
    setCallMinimized(false);
    setElapsedSeconds(0);
    cleanupPeerResources();
    if (!callId) return;
    try {
      const result = await callApiJson<{ ended: boolean; call: CallSessionState | null }>(
        `/api/messaging/calls/${callId}/leave`,
        {
          method: "POST",
          body: JSON.stringify({}),
        },
      );
      if (result.ended || !result.call) {
        removeCallFromState(callId);
      } else {
        upsertCallInState(result.call);
      }
    } catch {
      removeCallFromState(callId);
    }
  }, [cleanupPeerResources, removeCallFromState, upsertCallInState]);

  const startConversationCall = useCallback(
    async (conversationId: string, mode: CallMode) => {
      const existingInConversation = callsRef.current.find(
        (call) => call.conversationId === conversationId,
      );
      if (activeCallIdRef.current && activeCallIdRef.current === existingInConversation?.id) {
        setCallMinimized(false);
        return;
      }
      if (activeCallIdRef.current) {
        await leaveActiveCall();
      }

      setCallBusy(true);
      setCallNotice(undefined);
      try {
        const wantVideo =
          existingInConversation ? existingInConversation.mode === "VIDEO" : mode === "VIDEO";
        const media = await acquireCallMedia(wantVideo);
        localStreamRef.current = media.stream;
        setLocalStream(media.stream);
        setAudioEnabled(media.audioEnabled);
        setVideoEnabled(media.videoEnabled);
        if (media.notice) setCallNotice(media.notice);

        const result = await callApiJson<{ call: CallSessionState; existing: boolean }>(
          `/api/messaging/conversations/${conversationId}/calls`,
          {
            method: "POST",
            body: JSON.stringify({
              mode,
              audioEnabled: media.audioEnabled,
              videoEnabled: media.videoEnabled,
            }),
          },
        );
        upsertCallInState(result.call);
        activeCallIdRef.current = result.call.id;
        setActiveCallId(result.call.id);
        setCallMinimized(false);
        onOpenConversation?.(result.call.conversationId);
      } catch (cause) {
        cleanupPeerResources();
        onError?.(cause instanceof Error ? cause.message : "Unable to start call.");
      } finally {
        setCallBusy(false);
      }
    },
    [cleanupPeerResources, leaveActiveCall, onError, onOpenConversation, upsertCallInState],
  );

  const acceptCall = useCallback(
    async (callId: string, forceAudioOnly = false) => {
      const targetCall = callsRef.current.find((call) => call.id === callId);
      if (activeCallIdRef.current && activeCallIdRef.current !== callId) {
        await leaveActiveCall();
      }
      setCallBusy(true);
      setCallNotice(undefined);
      try {
        const wantVideo = !forceAudioOnly && targetCall?.mode === "VIDEO";
        const media = await acquireCallMedia(wantVideo);
        localStreamRef.current = media.stream;
        setLocalStream(media.stream);
        setAudioEnabled(media.audioEnabled);
        setVideoEnabled(media.videoEnabled);
        if (media.notice) setCallNotice(media.notice);

        const result = await callApiJson<{ call: CallSessionState }>(
          `/api/messaging/calls/${callId}/join`,
          {
            method: "POST",
            body: JSON.stringify({
              audioEnabled: media.audioEnabled,
              videoEnabled: media.videoEnabled,
            }),
          },
        );
        upsertCallInState(result.call);
        activeCallIdRef.current = result.call.id;
        setActiveCallId(result.call.id);
        setCallMinimized(false);
        onOpenConversation?.(result.call.conversationId);
      } catch (cause) {
        cleanupPeerResources();
        onError?.(cause instanceof Error ? cause.message : "Unable to join call.");
      } finally {
        setCallBusy(false);
      }
    },
    [cleanupPeerResources, leaveActiveCall, onError, onOpenConversation, upsertCallInState],
  );

  const declineIncomingCall = useCallback(
    async (callId: string) => {
      try {
        const result = await callApiJson<{ ended: boolean; call: CallSessionState | null }>(
          `/api/messaging/calls/${callId}/decline`,
          {
            method: "POST",
            body: JSON.stringify({}),
          },
        );
        if (result.ended || !result.call) {
          removeCallFromState(callId);
        } else {
          upsertCallInState(result.call);
        }
      } catch (cause) {
        onError?.(cause instanceof Error ? cause.message : "Unable to decline call.");
      }
    },
    [onError, removeCallFromState, upsertCallInState],
  );

  const toggleAudio = useCallback(async () => {
    const callId = activeCallIdRef.current;
    if (!callId) return;

    const nextEnabled = !audioEnabled;
    let stream = localStreamRef.current;

    if (nextEnabled) {
      const existingTracks = stream?.getAudioTracks() ?? [];
      if (existingTracks.length > 0) {
        for (const track of existingTracks) track.enabled = true;
      } else if (navigator.mediaDevices?.getUserMedia) {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false,
          });
          const micTrack = micStream.getAudioTracks()[0];
          if (micTrack) {
            if (!stream) {
              stream = new MediaStream();
              localStreamRef.current = stream;
            }
            stream.addTrack(micTrack);
            setLocalStream(new MediaStream(stream.getTracks()));
            for (const entry of peersRef.current.values()) {
              const audioTransceiver = entry.pc
                .getTransceivers()
                .find(
                  (transceiver) =>
                    transceiver.sender.track?.kind === "audio" ||
                    transceiver.receiver.track?.kind === "audio",
                );
              if (audioTransceiver) {
                if (audioTransceiver.direction === "recvonly") {
                  audioTransceiver.direction = "sendrecv";
                }
                await audioTransceiver.sender.replaceTrack(micTrack);
              } else {
                entry.pc.addTrack(micTrack, stream);
              }
            }
          }
        } catch {
          setCallNotice("Unable to access your microphone.");
          return;
        }
      }
    } else if (stream) {
      for (const track of stream.getAudioTracks()) {
        track.enabled = false;
      }
    }

    setAudioEnabled(nextEnabled);
    try {
      const result = await callApiJson<{ call: CallSessionState }>(
        `/api/messaging/calls/${callId}/media`,
        {
          method: "PATCH",
          body: JSON.stringify({ audioEnabled: nextEnabled }),
        },
      );
      upsertCallInState(result.call);
    } catch {
      // Keep local toggle even if media broadcast fails transiently
    }
  }, [audioEnabled, upsertCallInState]);

  const toggleVideo = useCallback(async () => {
    const callId = activeCallIdRef.current;
    if (!callId) return;

    const nextEnabled = !videoEnabled;
    let stream = localStreamRef.current;

    if (nextEnabled) {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCallNotice("Camera is unavailable on this browser connection.");
        return;
      }
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            facingMode: "user",
          },
        });
        const camTrack = camStream.getVideoTracks()[0];
        if (!camTrack) {
          setCallNotice("No camera track was detected.");
          return;
        }
        if (!stream) {
          stream = new MediaStream();
          localStreamRef.current = stream;
        }
        for (const oldVideo of stream.getVideoTracks()) {
          stream.removeTrack(oldVideo);
          oldVideo.stop();
        }
        stream.addTrack(camTrack);
        setLocalStream(new MediaStream(stream.getTracks()));

        for (const entry of peersRef.current.values()) {
          const videoTransceiver = entry.pc
            .getTransceivers()
            .find(
              (transceiver) =>
                transceiver.sender.track?.kind === "video" ||
                transceiver.receiver.track?.kind === "video",
            );
          if (videoTransceiver) {
            if (videoTransceiver.direction === "recvonly") {
              videoTransceiver.direction = "sendrecv";
            }
            await videoTransceiver.sender.replaceTrack(camTrack);
          } else {
            entry.pc.addTrack(camTrack, stream);
          }
        }
      } catch {
        setCallNotice("Camera permission denied or camera unavailable.");
        return;
      }
    } else if (stream) {
      for (const oldVideo of stream.getVideoTracks()) {
        stream.removeTrack(oldVideo);
        oldVideo.stop();
      }
      setLocalStream(new MediaStream(stream.getTracks()));
      for (const entry of peersRef.current.values()) {
        const videoTransceiver = entry.pc
          .getTransceivers()
          .find(
            (transceiver) =>
              transceiver.sender.track?.kind === "video" ||
              transceiver.receiver.track?.kind === "video",
          );
        if (videoTransceiver) {
          await videoTransceiver.sender.replaceTrack(null).catch(() => undefined);
        }
      }
    }

    setVideoEnabled(nextEnabled);
    try {
      const result = await callApiJson<{ call: CallSessionState }>(
        `/api/messaging/calls/${callId}/media`,
        {
          method: "PATCH",
          body: JSON.stringify({ videoEnabled: nextEnabled }),
        },
      );
      upsertCallInState(result.call);
    } catch {
      // Keep local state if PATCH transiently fails
    }
  }, [upsertCallInState, videoEnabled]);

  const dismissNotice = useCallback(() => setCallNotice(undefined), []);

  return {
    calls,
    activeCall,
    incomingCalls,
    localStream,
    remoteStreams,
    peerStates,
    audioEnabled,
    videoEnabled,
    callBusy,
    callNotice,
    callMinimized,
    elapsedSeconds,
    setCallMinimized,
    dismissNotice,
    startConversationCall,
    acceptCall,
    declineIncomingCall,
    leaveActiveCall,
    toggleAudio,
    toggleVideo,
  };
}

function StreamMediaView({
  stream,
  kind,
  muted,
  className,
}: {
  stream: MediaStream;
  kind: "video" | "audio";
  muted?: boolean;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const element = kind === "video" ? videoRef.current : audioRef.current;
    if (!element) return;
    if (element.srcObject !== stream) {
      element.srcObject = stream;
    }
    void element.play().catch(() => undefined);
  }, [kind, stream]);

  if (kind === "video") {
    return (
      <video
        ref={videoRef}
        className={className}
        autoPlay
        playsInline
        muted={muted}
      />
    );
  }
  return <audio ref={audioRef} autoPlay playsInline muted={muted} />;
}

export function IncomingCallBanners({
  calls,
  busy,
  onAccept,
  onDecline,
}: {
  calls: CallSessionState[];
  busy: boolean;
  onAccept: (callId: string, audioOnly?: boolean) => void;
  onDecline: (callId: string) => void;
}) {
  if (calls.length === 0) return null;

  return (
    <div className="call-incoming-stack" role="region" aria-label="Incoming calls">
      {calls.map((call) => (
        <div key={call.id} className="call-incoming-banner" role="alertdialog" aria-label={`Incoming ${call.mode.toLowerCase()} call`}>
          <div className="call-incoming-meta">
            <span className="call-incoming-icon" aria-hidden="true">
              {call.mode === "VIDEO" ? <Video size={18} /> : <PhoneIncoming size={18} />}
            </span>
            <div className="call-incoming-copy">
              <strong>
                {call.startedByName} · Incoming {call.mode === "VIDEO" ? "video" : "audio"} call
              </strong>
              <span>
                {call.conversationType === "GROUP"
                  ? `Group: ${call.conversationTitle}`
                  : "Direct message call"}
              </span>
            </div>
          </div>
          <div className="call-incoming-actions">
            {call.mode === "VIDEO" ? (
              <button
                type="button"
                className="user-secondary-button"
                disabled={busy}
                onClick={() => onAccept(call.id, true)}
                title="Join with audio only"
              >
                <Phone size={14} aria-hidden="true" />
                Audio only
              </button>
            ) : null}
            <button
              type="button"
              className="user-primary-button call-accept-button"
              disabled={busy}
              onClick={() => onAccept(call.id, false)}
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
              disabled={busy}
              onClick={() => onDecline(call.id)}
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

export function FloatingActiveCallBar({
  call,
  elapsedSeconds,
  audioEnabled,
  videoEnabled,
  onToggleAudio,
  onToggleVideo,
  onReturnToCall,
  onLeave,
}: {
  call: CallSessionState;
  elapsedSeconds: number;
  audioEnabled: boolean;
  videoEnabled: boolean;
  onToggleAudio: () => void;
  onToggleVideo: () => void;
  onReturnToCall: () => void;
  onLeave: () => void;
}) {
  const joinedCount = call.participants.filter((p) => p.status === "JOINED").length;
  return (
    <div className="call-floating-bar" role="region" aria-label="Ongoing call">
      <div className="call-floating-info">
        <span className="call-live-dot" aria-hidden="true" />
        <div>
          <strong>
            {call.conversationTitle} ({call.mode === "VIDEO" ? "Video call" : "Audio call"})
          </strong>
          <span className="call-tabular">
            {formatCallDuration(elapsedSeconds)} · {joinedCount} connected
          </span>
        </div>
      </div>
      <div className="call-floating-actions">
        <button
          type="button"
          className={`call-control-btn${!audioEnabled ? " is-off" : ""}`}
          onClick={onToggleAudio}
          aria-label={audioEnabled ? "Mute microphone" : "Unmute microphone"}
          title={audioEnabled ? "Mute" : "Unmute"}
        >
          {audioEnabled ? <Mic size={15} /> : <MicOff size={15} />}
        </button>
        <button
          type="button"
          className={`call-control-btn${!videoEnabled ? " is-off" : ""}`}
          onClick={onToggleVideo}
          aria-label={videoEnabled ? "Turn camera off" : "Turn camera on"}
          title={videoEnabled ? "Camera off" : "Camera on"}
        >
          {videoEnabled ? <Video size={15} /> : <VideoOff size={15} />}
        </button>
        <button
          type="button"
          className="user-secondary-button"
          onClick={onReturnToCall}
        >
          <Maximize2 size={14} aria-hidden="true" />
          Open call
        </button>
        <button
          type="button"
          className="call-hangup-btn"
          onClick={onLeave}
          aria-label="Leave call"
        >
          <PhoneOff size={15} aria-hidden="true" />
          Leave
        </button>
      </div>
    </div>
  );
}

function ParticipantTile({
  participant,
  isSelf,
  stream,
  connectionState,
  isVideoCall,
}: {
  participant: CallParticipantState;
  isSelf: boolean;
  stream: MediaStream | undefined;
  connectionState?: RTCPeerConnectionState;
  isVideoCall: boolean;
}) {
  const hasLiveVideoTrack =
    Boolean(stream) &&
    stream!.getVideoTracks().some((track) => track.readyState === "live" && track.enabled);
  const showVideo = participant.videoEnabled && hasLiveVideoTrack;

  const statusText = isSelf
    ? "You"
    : participant.status === "RINGING"
      ? "Ringing…"
      : participant.status === "DECLINED"
        ? "Declined"
        : participant.status === "LEFT"
          ? "Left"
          : connectionState === "connected"
            ? "Connected"
            : "Connecting…";

  return (
    <div
      className={`call-participant-tile${
        participant.status === "JOINED" ? " is-joined" : " is-waiting"
      }${showVideo ? " has-video" : ""}`}
    >
      {/* Always bind audio playback separately from muted video so toggling camera never interrupts audio */}
      {!isSelf && stream && participant.status === "JOINED" ? (
        <StreamMediaView stream={stream} kind="audio" />
      ) : null}

      {showVideo && stream ? (
        <StreamMediaView
          stream={stream}
          kind="video"
          muted
          className={`call-video-element${isSelf ? " is-self-mirror" : ""}`}
        />
      ) : (
        <div className={`call-avatar-stage${isVideoCall ? "" : " is-audio-mode"}`}>
          <div className="call-avatar-circle">
            <ProfilePhotoImage
              userId={participant.userId}
              hasPhoto={participant.hasPhoto}
              name={participant.fullName}
              size={58}
              previewable={false}
              fallback={<span>{callInitials(participant.fullName)}</span>}
            />
          </div>
          {participant.status === "RINGING" ? (
            <span className="call-ringing-label">Ringing…</span>
          ) : null}
        </div>
      )}

      <div className="call-tile-footer">
        <div className="call-tile-identity">
          <strong>{isSelf ? `${participant.fullName} (You)` : participant.fullName}</strong>
          <span>{statusText}</span>
        </div>
        <div className="call-tile-indicators">
          <span
            className={`call-tile-mic${participant.audioEnabled ? "" : " is-muted"}`}
            title={participant.audioEnabled ? "Microphone active" : "Muted"}
          >
            {participant.audioEnabled ? (
              <Mic size={12} aria-hidden="true" />
            ) : (
              <MicOff size={12} aria-hidden="true" />
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

export function MessagingCallStage({
  call,
  currentUserId,
  localStream,
  remoteStreams,
  peerStates,
  audioEnabled,
  videoEnabled,
  elapsedSeconds,
  minimized,
  notice,
  onDismissNotice,
  onToggleMinimized,
  onToggleAudio,
  onToggleVideo,
  onLeave,
}: {
  call: CallSessionState;
  currentUserId: string;
  localStream: MediaStream | null;
  remoteStreams: Record<string, MediaStream>;
  peerStates: Record<string, RTCPeerConnectionState>;
  audioEnabled: boolean;
  videoEnabled: boolean;
  elapsedSeconds: number;
  minimized: boolean;
  notice?: string;
  onDismissNotice: () => void;
  onToggleMinimized: () => void;
  onToggleAudio: () => void;
  onToggleVideo: () => void;
  onLeave: () => void;
}) {
  const activeParticipants = useMemo(() => {
    const ordered = [...call.participants].filter(
      (participant) =>
        participant.status === "JOINED" || participant.status === "RINGING",
    );
    ordered.sort((a, b) => {
      if (a.userId === currentUserId) return -1;
      if (b.userId === currentUserId) return 1;
      if (a.status === "JOINED" && b.status !== "JOINED") return -1;
      if (b.status === "JOINED" && a.status !== "JOINED") return 1;
      return a.fullName.localeCompare(b.fullName);
    });
    return ordered;
  }, [call.participants, currentUserId]);

  const joinedCount = call.participants.filter((p) => p.status === "JOINED").length;
  const ringingCount = call.participants.filter((p) => p.status === "RINGING").length;
  const hasAnyVideo =
    videoEnabled ||
    activeParticipants.some((p) => p.userId !== currentUserId && p.videoEnabled);

  if (minimized) {
    return (
      <div className="call-stage-minimized" role="region" aria-label="Minimized call controls">
        <div className="call-stage-summary">
          <span className="call-live-dot" aria-hidden="true" />
          <strong>
            {call.mode === "VIDEO" ? "Video call" : "Audio call"} · {call.conversationTitle}
          </strong>
          <span className="call-tabular">
            {formatCallDuration(elapsedSeconds)} · {joinedCount} in call
            {ringingCount > 0 ? `, ${ringingCount} ringing` : ""}
          </span>
        </div>
        <div className="call-stage-controls">
          <button
            type="button"
            className={`call-control-btn${!audioEnabled ? " is-off" : ""}`}
            onClick={onToggleAudio}
            aria-label={audioEnabled ? "Mute microphone" : "Unmute microphone"}
          >
            {audioEnabled ? <Mic size={15} /> : <MicOff size={15} />}
          </button>
          <button
            type="button"
            className={`call-control-btn${!videoEnabled ? " is-off" : ""}`}
            onClick={onToggleVideo}
            aria-label={videoEnabled ? "Turn camera off" : "Turn camera on"}
          >
            {videoEnabled ? <Video size={15} /> : <VideoOff size={15} />}
          </button>
          <button
            type="button"
            className="user-secondary-button"
            onClick={onToggleMinimized}
          >
            <Maximize2 size={14} aria-hidden="true" />
            Expand
          </button>
          <button
            type="button"
            className="call-hangup-btn"
            onClick={onLeave}
          >
            <PhoneOff size={14} aria-hidden="true" />
            End call
          </button>
        </div>
      </div>
    );
  }

  const gridCount = Math.max(1, activeParticipants.length);
  const gridClass =
    gridCount === 1
      ? "is-single"
      : gridCount === 2
        ? "is-two"
        : gridCount <= 4
          ? "is-four"
          : "is-many";

  return (
    <section
      className={`call-stage${hasAnyVideo ? " is-video" : " is-audio"}`}
      aria-label={`${call.mode === "VIDEO" ? "Video" : "Audio"} call with ${call.conversationTitle}`}
    >
      <header className="call-stage-header">
        <div className="call-stage-title">
          <span className="call-live-dot" aria-hidden="true" />
          {call.conversationType === "GROUP" ? (
            <Users size={15} aria-hidden="true" />
          ) : call.mode === "VIDEO" ? (
            <Video size={15} aria-hidden="true" />
          ) : (
            <Volume2 size={15} aria-hidden="true" />
          )}
          <strong>{call.conversationTitle}</strong>
          <span className="call-stage-meta call-tabular">
            {call.mode === "VIDEO" ? "Video call" : "Audio call"} ·{" "}
            {formatCallDuration(elapsedSeconds)} · {joinedCount} active
            {ringingCount > 0 ? `, ${ringingCount} ringing` : ""}
          </span>
        </div>
        <button
          type="button"
          className="user-secondary-button"
          onClick={onToggleMinimized}
          title="Minimize call to focus on chat history"
        >
          <Minimize2 size={14} aria-hidden="true" />
          Minimize
        </button>
      </header>

      {notice ? (
        <div className="call-notice-banner" role="status">
          <span>{notice}</span>
          <button type="button" onClick={onDismissNotice} aria-label="Dismiss notice">
            <X size={13} />
          </button>
        </div>
      ) : null}

      <div className={`call-stage-grid ${gridClass}`}>
        {activeParticipants.map((participant) => {
          const isSelf = participant.userId === currentUserId;
          return (
            <ParticipantTile
              key={participant.userId}
              participant={
                isSelf
                  ? { ...participant, audioEnabled, videoEnabled }
                  : participant
              }
              isSelf={isSelf}
              stream={isSelf ? (localStream ?? undefined) : remoteStreams[participant.userId]}
              connectionState={peerStates[participant.userId]}
              isVideoCall={hasAnyVideo}
            />
          );
        })}
      </div>

      <footer className="call-stage-footer">
        <button
          type="button"
          className={`call-control-btn is-labeled${!audioEnabled ? " is-off" : ""}`}
          onClick={onToggleAudio}
        >
          {audioEnabled ? <Mic size={16} aria-hidden="true" /> : <MicOff size={16} aria-hidden="true" />}
          <span>{audioEnabled ? "Mute" : "Unmute"}</span>
        </button>
        <button
          type="button"
          className={`call-control-btn is-labeled${!videoEnabled ? " is-off" : ""}`}
          onClick={onToggleVideo}
        >
          {videoEnabled ? (
            <Video size={16} aria-hidden="true" />
          ) : (
            <VideoOff size={16} aria-hidden="true" />
          )}
          <span>{videoEnabled ? "Camera off" : "Camera on"}</span>
        </button>
        <button
          type="button"
          className="call-hangup-btn is-labeled"
          onClick={onLeave}
        >
          <PhoneOff size={16} aria-hidden="true" />
          <span>{call.conversationType === "GROUP" ? "Leave call" : "End call"}</span>
        </button>
      </footer>
    </section>
  );
}

export function ActiveConversationCallPrompt({
  call,
  busy,
  onJoin,
}: {
  call: CallSessionState;
  busy: boolean;
  onJoin: (callId: string, audioOnly?: boolean) => void;
}) {
  const joinedCount = call.participants.filter((p) => p.status === "JOINED").length;
  return (
    <div className="call-thread-prompt" role="region" aria-label="Ongoing call in this conversation">
      <div className="call-thread-prompt-copy">
        <PhoneCall size={15} aria-hidden="true" />
        <span>
          Ongoing {call.mode === "VIDEO" ? "video" : "audio"} call started by{" "}
          <strong>{call.startedByName}</strong> ({joinedCount} connected)
        </span>
      </div>
      <div className="call-thread-prompt-actions">
        {call.mode === "VIDEO" ? (
          <button
            type="button"
            className="user-secondary-button"
            disabled={busy}
            onClick={() => onJoin(call.id, true)}
          >
            Join audio
          </button>
        ) : null}
        <button
          type="button"
          className="user-primary-button call-accept-button"
          disabled={busy}
          onClick={() => onJoin(call.id, false)}
        >
          {call.mode === "VIDEO" ? <Video size={14} aria-hidden="true" /> : <Phone size={14} aria-hidden="true" />}
          Join call
        </button>
      </div>
    </div>
  );
}
