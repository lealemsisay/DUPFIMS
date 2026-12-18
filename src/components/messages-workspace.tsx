"use client";

import {
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  CornerUpLeft,
  Loader2,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  Paperclip,
  Phone,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  User,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react";
import { ProfilePhotoImage } from "./profile-photo-image";
import { ReadableErrorAlert } from "./readable-error-alert";
import {
  ActiveConversationCallPrompt,
  CallPermissionDialog,
  FloatingActiveCallBar,
  IncomingCallBanners,
  MessagingCallStage,
  useMessagingCalls,
} from "./messaging-call-dock";
import { formatCallDuration, type CallHistoryEntry } from "@/lib/call-types";
import { apiError } from "@/lib/readable-errors";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";

type Person = {
  id: string;
  fullName: string;
  username: string;
  profilePhotoUpdatedAt?: string | null;
};

type ChatAttachment = {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
};

type ChatMessage = {
  id: string;
  conversationId: string;
  body: string;
  status: "APPROVED" | "PENDING" | "REJECTED" | "RETURNED";
  approvalReason: string | null;
  approvedAt: string | null;
  approvedBy: Person | null;
  createdAt: string;
  updatedAt: string;
  sender: Person;
  replyTo: {
    id: string;
    body: string;
    createdAt: string;
    sender: Person;
  } | null;
  attachments: ChatAttachment[];
};

type Participant = {
  id: string;
  userId: string;
  fullName: string;
  username: string;
  roles: string[];
  joinedAt: string;
  lastReadAt: string | null;
  isAdmin: boolean;
  hasPhoto: boolean;
};

type Conversation = {
  id: string;
  type: "DIRECT" | "GROUP";
  title: string | null;
  displayName: string;
  participants: Participant[];
  memberCount: number;
  membersVisibleToMembers: boolean;
  canViewMembers: boolean;
  canManageGroupPermissions: boolean;
  createdAt: string;
  updatedAt: string;
  lastMessage: ChatMessage | null;
  unreadCount: number;
  messageCount?: number;
  requiresApproval: boolean;
  canApprove: boolean;
};

type ConversationList = {
  conversations: Conversation[];
  unreadTotal: number;
  canSend: boolean;
  canBroadcast: boolean;
  requiresApproval: boolean;
  canApprove: boolean;
};

type ConversationThread = {
  id: string;
  type: "DIRECT" | "GROUP";
  title: string | null;
  displayName: string;
  participants: Participant[];
  memberCount: number;
  membersVisibleToMembers: boolean;
  canViewMembers: boolean;
  canManageGroupPermissions: boolean;
  messages: ChatMessage[];
  callHistory?: CallHistoryEntry[];
};

type ChatHistoryItem = {
  conversationId: string;
  type: "DIRECT" | "GROUP";
  displayName: string;
  memberCount: number;
  messageCount: number;
  callCount: number;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
  lastMessage: ChatMessage | null;
};

type MessagingHistoryResponse = {
  chats: ChatHistoryItem[];
  calls: CallHistoryEntry[];
  summary: {
    totalChats: number;
    totalMessages: number;
    totalCalls: number;
    audioCalls: number;
    videoCalls: number;
    totalDurationSeconds: number;
  };
};

type Recipient = {
  id: string;
  fullName: string;
  username: string;
  roles: string[];
  isPfExecutive: boolean;
  hasPhoto: boolean;
};

type RecipientList = {
  canSend: boolean;
  canBroadcast: boolean;
  requiresApproval: boolean;
  recipients: Recipient[];
};

type PendingApproval = ChatMessage & {
  conversation: {
    id: string;
    title: string | null;
    type: "DIRECT" | "GROUP";
    participantNames: string[];
  };
};

type AttachmentDraft = {
  fileName: string;
  mimeType: string;
  contentBase64: string;
};

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const attachmentTypes =
  "image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,application/pdf,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const result = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) {
    throw apiError(response.status, result, result?.error ?? "The request could not be completed.");
  }
  if (!result) throw apiError(response.status, null, "The server returned an invalid response.", "Server Error");
  return result;
}

function formatTime(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  if (sameDay) {
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatHistoryDateTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatCallOutcome(entry: CallHistoryEntry) {
  switch (entry.outcome) {
    case "ACTIVE":
      return "In progress";
    case "COMPLETED":
      return `Answered · ${formatCallDuration(entry.durationSeconds)}`;
    case "DECLINED":
      return "Declined";
    case "MISSED":
      return "No answer";
    default:
      return entry.durationSeconds > 0
        ? `Ended · ${formatCallDuration(entry.durationSeconds)}`
        : "Ended";
  }
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function readFileAsBase64(file: File): Promise<AttachmentDraft> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve({
        fileName: file.name,
        mimeType: file.type,
        contentBase64: result.slice(result.indexOf(",") + 1),
      });
    };
    reader.onerror = () => reject(new Error("Unable to read that file."));
    reader.readAsDataURL(file);
  });
}

type CurrentChatUser = {
  id: string;
  fullName: string;
  roles: string[];
  hasPhoto?: boolean;
};

export function MessagesWorkspace({
  currentUserId,
  initialCanSend = false,
  currentUser,
}: {
  currentUserId: string;
  initialCanSend?: boolean;
  currentUser?: CurrentChatUser;
}) {
  const [list, setList] = useState<ConversationList | null>(null);
  const [thread, setThread] = useState<ConversationThread | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [search, setSearch] = useState("");
  const [mobileView, setMobileView] = useState<"list" | "thread">("list");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<AttachmentDraft[]>([]);
  const [sending, setSending] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // Keeps the polling loop stable while still refreshing whichever conversation
  // is currently open. Rebuilding the interval on every thread update made
  // delivery timing depend on render churn.
  const activeThreadIdRef = useRef<string | null>(null);
  const threadLoadSeqRef = useRef(0);
  const threadRefreshSeqRef = useRef(0);
  const pendingAcceptCallIdRef = useRef<string | null>(null);

  const [composeOpen, setComposeOpen] = useState(false);
  const [recipients, setRecipients] = useState<RecipientList | null>(null);
  const [recipientSearch, setRecipientSearch] = useState("");
  const [selectedRecipients, setSelectedRecipients] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState("");
  const [groupMode, setGroupMode] = useState(false);
  const [groupMembersVisible, setGroupMembersVisible] = useState(true);
  const [creating, setCreating] = useState(false);
  const [composeError, setComposeError] = useState<string>();

  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [approvalReasons, setApprovalReasons] = useState<Record<string, string>>({});
  const [approvalBusy, setApprovalBusy] = useState<string>();
  const [membersPanelOpen, setMembersPanelOpen] = useState(false);
  const [updatingGroupVisibility, setUpdatingGroupVisibility] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [selectedNewMembers, setSelectedNewMembers] = useState<string[]>([]);
  const [addingMembers, setAddingMembers] = useState(false);
  const [addMemberError, setAddMemberError] = useState<string>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<"all" | "chats" | "video" | "audio">("all");
  const [historySearch, setHistorySearch] = useState("");
  const [historyData, setHistoryData] = useState<MessagingHistoryResponse | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const canSend = list?.canSend ?? initialCanSend;
  const canApprove = list?.canApprove ?? false;
  const requiresApproval = list?.requiresApproval ?? false;

  const loadConversations = useCallback(async (term?: string) => {
    try {
      const query = term ? `?search=${encodeURIComponent(term)}` : "";
      const data = await apiJson<ConversationList>(`/api/messaging/conversations${query}`);
      setList(data);
      setError(undefined);
      return data;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load conversations.");
      return null;
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const data = await apiJson<MessagingHistoryResponse>("/api/messaging/history");
      setHistoryData(data);
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load chat and call history.");
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  // Scroll only the message-history pane. `scrollIntoView` can also scroll
  // ancestor/page containers, which breaks the fixed-composer layout.
  const scrollMessagesToBottom = useCallback(() => {
    const container = messagesEndRef.current?.closest(".messaging-messages") as HTMLElement | null;
    if (container) container.scrollTop = container.scrollHeight;
  }, []);

  const refreshThread = useCallback(async (conversationId: string) => {
    const requestId = ++threadRefreshSeqRef.current;
    try {
      const container = messagesEndRef.current?.closest(".messaging-messages") as HTMLElement | null;
      const nearBottom =
        !container ||
        container.scrollTop + container.clientHeight >= container.scrollHeight - 120;
      const data = await apiJson<ConversationThread>(
        `/api/messaging/conversations/${conversationId}`,
      );
      // A slower poll response must never replace a conversation the user has
      // since switched to, or an older refresh with a newer one.
      if (
        activeThreadIdRef.current !== conversationId ||
        requestId !== threadRefreshSeqRef.current
      ) {
        return;
      }
      setThread(data);
      // Keep following the newest group message unless the reader scrolled up.
      if (nearBottom) {
        window.setTimeout(scrollMessagesToBottom, 30);
      }
    } catch {
      /* keep the last rendered thread on transient refresh failures */
    }
  }, [scrollMessagesToBottom]);

  const loadThread = useCallback(async (conversationId: string) => {
    // Point polling at the new conversation immediately, before the request
    // finishes, so an older in-flight refresh cannot overwrite it.
    const switchedThread = activeThreadIdRef.current !== conversationId;
    activeThreadIdRef.current = conversationId;
    setHistoryOpen(false);
    if (switchedThread) {
      setMembersPanelOpen(false);
      setAddMemberOpen(false);
      setSelectedNewMembers([]);
    }
    const requestId = ++threadLoadSeqRef.current;
    setLoadingThread(true);
    try {
      const data = await apiJson<ConversationThread>(
        `/api/messaging/conversations/${conversationId}`,
      );
      if (requestId !== threadLoadSeqRef.current) return;
      setThread(data);
      setMobileView("thread");
      setError(undefined);
      await apiJson(`/api/messaging/conversations/${conversationId}/read`, {
        method: "PATCH",
        body: JSON.stringify({}),
      }).catch(() => undefined);
      if (requestId !== threadLoadSeqRef.current) return;
      await loadConversations();
      window.dispatchEvent(new Event("dupfims:messages-updated"));
      window.setTimeout(scrollMessagesToBottom, 30);
    } catch (cause) {
      if (requestId === threadLoadSeqRef.current) {
        setError(cause instanceof Error ? cause.message : "Unable to open this conversation.");
      }
    } finally {
      if (requestId === threadLoadSeqRef.current) setLoadingThread(false);
    }
  }, [loadConversations, scrollMessagesToBottom]);

  const {
    calls: activeCalls,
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
    permissionPrompt,
    setCallMinimized,
    dismissNotice,
    startConversationCall,
    acceptCall,
    confirmCallPermission,
    cancelCallPermission,
    declineIncomingCall,
    leaveActiveCall,
    toggleAudio,
    toggleVideo,
  } = useMessagingCalls({
    currentUserId,
    onOpenConversation: (conversationId) => {
      if (activeThreadIdRef.current !== conversationId) {
        void loadThread(conversationId);
      }
    },
    onError: setError,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadConversations();
      const params = new URLSearchParams(window.location.search);
      const requestedId = params.get("conversation");
      const acceptCallId = params.get("acceptCall");
      if (acceptCallId) {
        pendingAcceptCallIdRef.current = acceptCallId;
      }
      if (requestedId) {
        void loadThread(requestedId);
      }
    }, 0);
    const onOpenConversation = (event: Event) => {
      const custom = event as CustomEvent<{ conversationId?: string }>;
      if (custom.detail?.conversationId) {
        void loadThread(custom.detail.conversationId);
      }
    };
    window.addEventListener("dupfims:open-conversation", onOpenConversation);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("dupfims:open-conversation", onOpenConversation);
    };
  }, [loadConversations, loadThread]);

  useEffect(() => {
    const targetCallId = pendingAcceptCallIdRef.current;
    if (!targetCallId) return;
    const matchedCall = activeCalls.find((call) => call.id === targetCallId);
    if (!matchedCall) return;
    pendingAcceptCallIdRef.current = null;
    const url = new URL(window.location.href);
    url.searchParams.delete("acceptCall");
    window.history.replaceState(null, "", url.pathname + url.search);
    const timer = window.setTimeout(() => {
      void acceptCall(matchedCall.id);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [acceptCall, activeCalls]);

  useEffect(() => {
    activeThreadIdRef.current = thread?.id ?? null;
  }, [thread?.id]);

  // The chat panel is always visible, including when the mobile keyboard opens:
  // track the visual viewport instead of relying on the layout viewport alone.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const sync = () => {
      root.style.setProperty(
        "--messaging-visible-height",
        `${Math.round(viewport.height)}px`,
      );
    };
    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
      root.style.removeProperty("--messaging-visible-height");
    };
  }, []);

  useEffect(() => {
    // Reliable, short polling is used instead of trusting a single request:
    // every participant sees new group messages within a few seconds even when
    // the server has no persistent connection. Pause while the tab is hidden.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void loadConversations();
      const conversationId = activeThreadIdRef.current;
      if (conversationId) void refreshThread(conversationId);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [loadConversations, refreshThread]);

  // New group messages should appear as soon as the recipient returns to the
  // tab, without recreating the group or waiting for the poll interval.
  useEffect(() => {
    function refresh() {
      if (document.visibilityState === "hidden") return;
      void loadConversations();
      const conversationId = activeThreadIdRef.current;
      if (conversationId) void refreshThread(conversationId);
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadConversations, refreshThread]);

  const loadRecipients = useCallback(async () => {
    try {
      const data = await apiJson<RecipientList>("/api/messaging/recipients");
      setRecipients(data);
    } catch (cause) {
      setComposeError(cause instanceof Error ? cause.message : "Unable to load recipients.");
    }
  }, []);

  const loadApprovals = useCallback(async () => {
    try {
      const data = await apiJson<{ messages: PendingApproval[] }>("/api/messaging/approvals");
      setApprovals(data.messages);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load pending approvals.");
    }
  }, []);

  useEffect(() => {
    if (!canApprove || !approvalsOpen) return;
    const timer = window.setTimeout(() => void loadApprovals(), 0);
    return () => window.clearTimeout(timer);
  }, [canApprove, approvalsOpen, loadApprovals]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadConversations(search.trim() || undefined);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, loadConversations]);

  useEffect(() => {
    if (!composeOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !creating) {
        setComposeOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [composeOpen, creating]);

  function openCompose() {
    setComposeOpen(true);
    setComposeError(undefined);
    setSelectedRecipients([]);
    setGroupTitle("");
    setGroupMode(false);
    setGroupMembersVisible(true);
    setRecipientSearch("");
    if (!recipients) void loadRecipients();
  }

  function switchComposeMode(nextGroupMode: boolean) {
    setGroupMode(nextGroupMode);
    setComposeError(undefined);
    if (!nextGroupMode) {
      setSelectedRecipients((current) => current.slice(0, 1));
    }
  }

  async function createConversation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedRecipients.length === 0) {
      setComposeError("Choose at least one recipient.");
      return;
    }
    if (groupMode && !groupTitle.trim()) {
      setComposeError("Give the group a name.");
      return;
    }
    if (!groupMode && selectedRecipients.length !== 1) {
      setComposeError("A direct conversation needs exactly one recipient.");
      return;
    }
    if (groupMode && selectedRecipients.length < 2) {
      setComposeError("A group conversation needs at least two recipients.");
      return;
    }
    setCreating(true);
    setComposeError(undefined);
    try {
      const result = await apiJson<{ conversation: { id: string }; existing: boolean }>(
        "/api/messaging/conversations",
        {
          method: "POST",
          body: JSON.stringify({
            type: groupMode ? "GROUP" : "DIRECT",
            title: groupMode ? groupTitle.trim() : undefined,
            participantIds: selectedRecipients,
            ...(groupMode ? { membersVisibleToMembers: groupMembersVisible } : {}),
          }),
        },
      );
      setComposeOpen(false);
      setNotice(result.existing ? "Opened the existing conversation." : "Conversation started.");
      await loadConversations();
      await loadThread(result.conversation.id);
    } catch (cause) {
      setComposeError(cause instanceof Error ? cause.message : "Unable to start the conversation.");
    } finally {
      setCreating(false);
    }
  }

  async function submitDraftMessage() {
    if (!thread || !canSend || sending) return;
    if (!draft.trim() && attachments.length === 0) return;
    setSending(true);
    setError(undefined);
    try {
      await apiJson(`/api/messaging/conversations/${thread.id}/messages`, {
        method: "POST",
        body: JSON.stringify({
          body: draft.trim() || undefined,
          replyToId: replyTo?.id,
          attachments: attachments.length ? attachments : undefined,
        }),
      });
      setDraft("");
      setAttachments([]);
      setReplyTo(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await loadThread(thread.id);
      if (requiresApproval) setNotice("Message submitted for Peace Forum President approval.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to send the message.");
    } finally {
      setSending(false);
    }
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitDraftMessage();
  }

  async function addAttachments(files: FileList | null) {
    if (!files) return;
    const next: AttachmentDraft[] = [];
    for (const file of Array.from(files)) {
      if (file.size > MAX_FILE_BYTES) {
        setError(`"${file.name}" is larger than 5 MB.`);
        continue;
      }
      try {
        next.push(await readFileAsBase64(file));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Unable to read that file.");
      }
    }
    setAttachments((current) => [...current, ...next].slice(0, 5));
  }

  async function decideApproval(
    messageId: string,
    action: "APPROVE" | "REJECT" | "RETURN",
  ) {
    const reason = approvalReasons[messageId]?.trim();
    if (action !== "APPROVE" && !reason) {
      setError("Add a reason before rejecting or returning a message.");
      return;
    }
    setApprovalBusy(messageId);
    setError(undefined);
    try {
      await apiJson(`/api/messaging/messages/${messageId}/approval`, {
        method: "PATCH",
        body: JSON.stringify({ action, reason: reason || undefined }),
      });
      setApprovalReasons((current) => ({ ...current, [messageId]: "" }));
      setNotice(
        action === "APPROVE"
          ? "Message approved and delivered."
          : action === "REJECT"
            ? "Message rejected."
            : "Message returned to the sender.",
      );
      await loadApprovals();
      await loadConversations();
      if (thread) await loadThread(thread.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to record the decision.");
    } finally {
      setApprovalBusy(undefined);
    }
  }

  const availableRecipients = useMemo(
    () => (recipients?.recipients ?? []).filter((recipient) => recipient.id !== currentUserId),
    [recipients, currentUserId],
  );

  const filteredRecipients = useMemo(() => {
    const term = recipientSearch.trim().toLowerCase();
    if (!term) return availableRecipients;
    return availableRecipients.filter(
      (recipient) =>
        recipient.fullName.toLowerCase().includes(term) ||
        recipient.username.toLowerCase().includes(term) ||
        recipient.roles.some((role) => role.toLowerCase().includes(term)),
    );
  }, [availableRecipients, recipientSearch]);

  const existingDirectRecipientIds = useMemo(() => {
    const ids = new Set<string>();
    for (const conversation of list?.conversations ?? []) {
      if (conversation.type !== "DIRECT") continue;
      for (const participant of conversation.participants) {
        if (participant.userId !== currentUserId) ids.add(participant.userId);
      }
    }
    return ids;
  }, [list, currentUserId]);

  const selectedRecipientObjects = useMemo(
    () => availableRecipients.filter((recipient) => selectedRecipients.includes(recipient.id)),
    [availableRecipients, selectedRecipients],
  );

  const filteredHistoryEntries = useMemo(() => {
    if (!historyData) return [];
    const term = historySearch.trim().toLowerCase();
    const chatRows =
      historyFilter === "all" || historyFilter === "chats"
        ? historyData.chats
            .filter((chat) => {
              if (!term) return true;
              return (
                chat.displayName.toLowerCase().includes(term) ||
                (chat.lastMessage?.body.toLowerCase().includes(term) ?? false) ||
                (chat.lastMessage?.sender.fullName.toLowerCase().includes(term) ?? false)
              );
            })
            .map((chat) => ({
              kind: "chat" as const,
              sortAt: chat.updatedAt,
              chat,
            }))
        : [];

    const callRows =
      historyFilter === "all" || historyFilter === "video" || historyFilter === "audio"
        ? historyData.calls
            .filter((call) => {
              if (historyFilter === "video" && call.mode !== "VIDEO") return false;
              if (historyFilter === "audio" && call.mode !== "AUDIO") return false;
              if (!term) return true;
              return (
                call.conversationTitle.toLowerCase().includes(term) ||
                call.startedByName.toLowerCase().includes(term)
              );
            })
            .map((call) => ({
              kind: "call" as const,
              sortAt: call.startedAt,
              call,
            }))
        : [];

    return [...chatRows, ...callRows].sort((a, b) => b.sortAt.localeCompare(a.sortAt));
  }, [historyData, historyFilter, historySearch]);

  const threadTimeline = useMemo(() => {
    if (!thread) return [];
    return [
      ...thread.messages.map((message) => ({
        kind: "message" as const,
        sortAt: message.createdAt,
        message,
      })),
      ...(thread.callHistory ?? []).map((call) => ({
        kind: "call" as const,
        sortAt: call.startedAt,
        call,
      })),
    ].sort((a, b) => new Date(a.sortAt).getTime() - new Date(b.sortAt).getTime());
  }, [thread]);

  function toggleRecipient(id: string) {
    if (id === currentUserId) return;
    setComposeError(undefined);
    if (!groupMode) {
      setSelectedRecipients((current) => (current[0] === id ? [] : [id]));
      return;
    }
    setSelectedRecipients((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  async function addGroupMembers() {
    if (!thread || selectedNewMembers.length === 0) return;
    setAddingMembers(true);
    setAddMemberError(undefined);
    try {
      await apiJson(`/api/messaging/conversations/${thread.id}/participants`, {
        method: "POST",
        body: JSON.stringify({ participantIds: selectedNewMembers }),
      });
      setSelectedNewMembers([]);
      setAddMemberOpen(false);
      setNotice("Member(s) added to the group conversation.");
      await refreshThread(thread.id);
      await loadConversations();
    } catch (cause) {
      setAddMemberError(cause instanceof Error ? cause.message : "Unable to add members.");
    } finally {
      setAddingMembers(false);
    }
  }

  async function toggleGroupMembersVisibility(nextVisible: boolean) {
    if (!thread || thread.type !== "GROUP" || !thread.canManageGroupPermissions) return;
    setUpdatingGroupVisibility(true);
    setError(undefined);
    try {
      await apiJson(`/api/messaging/conversations/${thread.id}/permissions`, {
        method: "PATCH",
        body: JSON.stringify({ membersVisibleToMembers: nextVisible }),
      });
      setNotice(
        nextVisible
          ? "Group member list is now visible to all members."
          : "Group member list is now restricted to group administrators.",
      );
      await refreshThread(thread.id);
      await loadConversations();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to update group member visibility.",
      );
    } finally {
      setUpdatingGroupVisibility(false);
    }
  }

  return (
    <div className="messaging-workspace">
      {error ? (
        <div className="readable-error-wrapper">
          <ReadableErrorAlert message={error} />
          <button type="button" onClick={() => setError(undefined)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      ) : null}
      {notice ? (
        <div className="user-alert is-success" role="status">
          {notice}
          <button type="button" onClick={() => setNotice(undefined)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      ) : null}

      <IncomingCallBanners
        calls={incomingCalls}
        busy={callBusy}
        onAccept={(callId, audioOnly) => void acceptCall(callId, audioOnly)}
        onDecline={(callId) => void declineIncomingCall(callId)}
      />

      {activeCall && (!thread || thread.id !== activeCall.conversationId) ? (
        <FloatingActiveCallBar
          call={activeCall}
          elapsedSeconds={elapsedSeconds}
          audioEnabled={audioEnabled}
          videoEnabled={videoEnabled}
          onToggleAudio={() => void toggleAudio()}
          onToggleVideo={() => void toggleVideo()}
          onReturnToCall={() => {
            setCallMinimized(false);
            void loadThread(activeCall.conversationId);
          }}
          onLeave={() => void leaveActiveCall()}
        />
      ) : null}

      <div className={`messaging-layout${mobileView === "thread" ? " show-thread" : ""}`}>
        <aside className="messaging-sidebar" aria-label="Conversations">
          <div className="messaging-sidebar-header">
            <div>
              <h2>Messages</h2>
              {list && list.unreadTotal > 0 ? (
                <span className="messaging-unread-summary">{list.unreadTotal} unread</span>
              ) : null}
            </div>
            <div className="messaging-sidebar-actions">
              <button
                type="button"
                className="user-icon-button"
                onClick={() => {
                  void loadConversations();
                  if (historyOpen) void loadHistory();
                }}
                aria-label="Refresh conversations"
                title="Refresh"
              >
                <RefreshCw size={15} />
              </button>
              {canSend ? (
                <button
                  type="button"
                  className="user-primary-button"
                  onClick={openCompose}
                  aria-label="Create new message"
                  title="Create new message"
                >
                  <MessageSquarePlus size={15} aria-hidden="true" /> New message
                </button>
              ) : null}
            </div>
          </div>

          <div className="messaging-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search conversations"
              aria-label="Search conversations"
            />
          </div>

          <button
            type="button"
            className={`messaging-history-toggle${historyOpen ? " is-active" : ""}`}
            onClick={() => {
              setHistoryOpen((prev) => {
                const next = !prev;
                if (next) {
                  setMobileView("thread");
                  void loadHistory();
                } else {
                  setMobileView(thread ? "thread" : "list");
                }
                return next;
              });
            }}
            aria-pressed={historyOpen}
            title="View chat, audio, and video call history"
          >
            <Clock size={15} aria-hidden="true" />
            <span>Chat &amp; call history</span>
          </button>

          {canApprove ? (
            <button
              type="button"
              className={`messaging-approvals-toggle${approvalsOpen ? " is-active" : ""}`}
              onClick={() => setApprovalsOpen((value) => !value)}
            >
              <ShieldCheck size={15} />
              Broadcast approvals
              {approvals.length > 0 ? (
                <span className="messaging-count">{approvals.length}</span>
              ) : null}
            </button>
          ) : null}

          {approvalsOpen && canApprove ? (
            <div className="messaging-approvals">
              {approvals.length === 0 ? (
                <p className="messaging-empty">No messages are awaiting approval.</p>
              ) : (
                approvals.map((message) => (
                  <div key={message.id} className="messaging-approval-card">
                    <div className="messaging-approval-meta">
                      <strong>{message.sender.fullName}</strong>
                      <span>{message.conversation.title ?? "Group conversation"}</span>
                    </div>
                    <p>{message.body}</p>
                    <input
                      type="text"
                      value={approvalReasons[message.id] ?? ""}
                      onChange={(event) =>
                        setApprovalReasons((current) => ({
                          ...current,
                          [message.id]: event.target.value,
                        }))
                      }
                      placeholder="Reason (required to reject or return)"
                    />
                    <div className="messaging-approval-actions">
                      <button
                        type="button"
                        className="user-primary-button"
                        disabled={approvalBusy === message.id}
                        onClick={() => void decideApproval(message.id, "APPROVE")}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className="user-secondary-button"
                        disabled={approvalBusy === message.id}
                        onClick={() => void decideApproval(message.id, "RETURN")}
                      >
                        Return
                      </button>
                      <button
                        type="button"
                        className="user-secondary-button is-destructive"
                        disabled={approvalBusy === message.id}
                        onClick={() => void decideApproval(message.id, "REJECT")}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : null}

          <div className="messaging-conversation-list">
            {loadingList ? (
              <p className="messaging-empty">Loading conversations…</p>
            ) : !list || list.conversations.length === 0 ? (
              <p className="messaging-empty">
                {search
                  ? "No conversations match your search."
                  : "No conversations yet. Start one to begin messaging."}
              </p>
            ) : (
              list.conversations.map((conversation) => {
                const other = conversation.participants.find(
                  (participant) => participant.userId !== currentUserId,
                );
                return (
                  <button
                    key={conversation.id}
                    type="button"
                    className={`messaging-conversation${
                      thread?.id === conversation.id ? " is-active" : ""
                    }`}
                    onClick={() => void loadThread(conversation.id)}
                  >
                    <span className="messaging-avatar" aria-hidden="true">
                      {conversation.type === "GROUP" ? (
                        <Users size={18} />
                      ) : (
                        <ProfilePhotoImage
                          userId={other?.id ?? ""}
                          hasPhoto={other?.hasPhoto}
                          name={other?.fullName ?? conversation.displayName}
                          size={32}
                          previewable={false}
                          fallback={initials(other?.fullName ?? conversation.displayName)}
                        />
                      )}
                    </span>
                    <span className="messaging-conversation-body">
                      <span className="messaging-conversation-top">
                        <strong>{conversation.displayName}</strong>
                        {conversation.lastMessage ? (
                          <time dateTime={conversation.lastMessage.createdAt}>
                            {formatTime(conversation.lastMessage.createdAt)}
                          </time>
                        ) : null}
                      </span>
                      <span className="messaging-conversation-bottom">
                        <span className="messaging-preview">
                          {activeCalls.some((call) => call.conversationId === conversation.id)
                            ? "Live call in progress"
                            : conversation.lastMessage
                              ? `${
                                  conversation.lastMessage.sender.id === currentUserId
                                    ? "You: "
                                    : conversation.type === "GROUP"
                                      ? `${conversation.lastMessage.sender.fullName}: `
                                      : ""
                                }${conversation.lastMessage.body}`
                              : "No messages yet"}
                        </span>
                        {conversation.unreadCount > 0 ? (
                          <span className="messaging-unread-badge">
                            {conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <section className="messaging-thread" aria-label="Conversation">
          {historyOpen ? (
            <div className="messaging-history-panel">
              <header className="messaging-thread-header">
                <button
                  type="button"
                  className="messaging-back"
                  onClick={() => {
                    setHistoryOpen(false);
                    setMobileView("list");
                  }}
                  aria-label="Back to conversations"
                >
                  <ArrowLeft size={18} />
                </button>
                <span className="messaging-avatar" aria-hidden="true">
                  <Clock size={17} />
                </span>
                <div className="messaging-thread-title">
                  <strong>Chat &amp; Call History</strong>
                  <span>Chats, audio calls, and video calls across your conversations</span>
                </div>
                <div className="messaging-thread-call-actions">
                  <button
                    type="button"
                    className="user-secondary-button"
                    onClick={() => void loadHistory()}
                    disabled={loadingHistory}
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    <span>{loadingHistory ? "Refreshing…" : "Refresh"}</span>
                  </button>
                  {thread ? (
                    <button
                      type="button"
                      className="user-primary-button"
                      onClick={() => setHistoryOpen(false)}
                    >
                      Back to chat
                    </button>
                  ) : null}
                </div>
              </header>

              <div className="messaging-history-body">
                {historyData ? (
                  <div className="messaging-history-summary">
                    <div className="messaging-history-stat">
                      <span>Chats</span>
                      <strong>{historyData.summary.totalChats}</strong>
                    </div>
                    <div className="messaging-history-stat">
                      <span>Messages</span>
                      <strong>{historyData.summary.totalMessages}</strong>
                    </div>
                    <div className="messaging-history-stat">
                      <span>Video calls</span>
                      <strong>{historyData.summary.videoCalls}</strong>
                    </div>
                    <div className="messaging-history-stat">
                      <span>Audio calls</span>
                      <strong>{historyData.summary.audioCalls}</strong>
                    </div>
                  </div>
                ) : null}

                <div className="messaging-history-controls">
                  <div className="messaging-history-tabs" role="tablist" aria-label="Filter history">
                    {(
                      [
                        ["all", "All activity"],
                        ["chats", "Chats"],
                        ["video", "Video calls"],
                        ["audio", "Audio calls"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={historyFilter === key}
                        className={`messaging-history-tab${historyFilter === key ? " is-active" : ""}`}
                        onClick={() => setHistoryFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="messaging-recipient-search-box messaging-history-search">
                    <Search size={14} className="messaging-recipient-search-icon" aria-hidden="true" />
                    <input
                      type="search"
                      value={historySearch}
                      onChange={(event) => setHistorySearch(event.target.value)}
                      placeholder="Filter by name, caller, or message…"
                      aria-label="Filter chat and call history"
                    />
                  </div>
                </div>

                <div className="messaging-history-list">
                  {loadingHistory && !historyData ? (
                    <p className="messaging-empty">Loading chat and call history…</p>
                  ) : !historyData ? (
                    <p className="messaging-empty">No history available yet.</p>
                  ) : filteredHistoryEntries.length === 0 ? (
                    <p className="messaging-empty">No matching chat messages or calls found.</p>
                  ) : (
                    filteredHistoryEntries.map((entry) => {
                      if (entry.kind === "call") {
                        const { call } = entry;
                        return (
                          <div key={`history-call-${call.callId}`} className="messaging-history-row">
                            <span
                              className={`messaging-history-icon is-${call.mode.toLowerCase()}`}
                              aria-hidden="true"
                            >
                              {call.mode === "VIDEO" ? <Video size={16} /> : <Phone size={16} />}
                            </span>
                            <div className="messaging-history-copy">
                              <div className="messaging-history-title-line">
                                <strong>{call.conversationTitle}</strong>
                                <span>
                                  {call.mode === "VIDEO" ? "Video call" : "Audio call"} ·{" "}
                                  {call.conversationType === "GROUP" ? "Group" : "Direct"}
                                </span>
                              </div>
                              <p className="messaging-history-meta-line">
                                Started by{" "}
                                {call.startedByUserId === currentUserId ? "you" : call.startedByName}{" "}
                                · {formatHistoryDateTime(call.startedAt)}
                              </p>
                            </div>
                            <span className={`messaging-history-outcome is-${call.outcome.toLowerCase()}`}>
                              {formatCallOutcome(call)}
                            </span>
                            <button
                              type="button"
                              className="user-secondary-button"
                              onClick={() => void loadThread(call.conversationId)}
                            >
                              Open chat
                            </button>
                          </div>
                        );
                      }

                      const { chat } = entry;
                      return (
                        <div key={`history-chat-${chat.conversationId}`} className="messaging-history-row">
                          <span className="messaging-history-icon is-chat" aria-hidden="true">
                            {chat.type === "GROUP" ? (
                              <Users size={16} />
                            ) : (
                              <MessageSquare size={16} />
                            )}
                          </span>
                          <div className="messaging-history-copy">
                            <div className="messaging-history-title-line">
                              <strong>{chat.displayName}</strong>
                              <span>
                                {chat.type === "GROUP"
                                  ? `Group · ${chat.memberCount} members`
                                  : "Direct chat"}{" "}
                                · {chat.messageCount} message{chat.messageCount === 1 ? "" : "s"}
                                {chat.callCount > 0
                                  ? ` · ${chat.callCount} call${chat.callCount === 1 ? "" : "s"}`
                                  : ""}
                              </span>
                            </div>
                            <p className="messaging-history-meta-line">
                              {chat.lastMessage
                                ? `${chat.lastMessage.sender.fullName}: ${chat.lastMessage.body}`
                                : "No messages yet"}{" "}
                              · {formatHistoryDateTime(chat.updatedAt)}
                            </p>
                          </div>
                          {chat.unreadCount > 0 ? (
                            <span className="messaging-history-unread">{chat.unreadCount} unread</span>
                          ) : null}
                          <button
                            type="button"
                            className="user-secondary-button"
                            onClick={() => void loadThread(chat.conversationId)}
                          >
                            Open chat
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          ) : thread ? (
            <>
              <header className="messaging-thread-header">
                <button
                  type="button"
                  className="messaging-back"
                  onClick={() => setMobileView("list")}
                  aria-label="Back to conversations"
                >
                  <ArrowLeft size={18} />
                </button>
                <span className="messaging-avatar" aria-hidden="true">
                  {thread.type === "GROUP" ? (
                    <Users size={18} />
                  ) : (
                    (() => {
                      const other = thread.participants.find((participant) => participant.userId !== currentUserId);
                      return (
                        <ProfilePhotoImage
                          userId={other?.id ?? other?.userId ?? ""}
                          hasPhoto={other?.hasPhoto}
                          name={other?.fullName ?? thread.displayName}
                          size={32}
                          fallback={initials(other?.fullName ?? thread.displayName)}
                        />
                      );
                    })()
                  )}
                </span>
                <div className="messaging-thread-title">
                  <strong>{thread.displayName}</strong>
                  <span>
                    {thread.type === "GROUP"
                      ? `${thread.memberCount ?? thread.participants.length} members${
                          !thread.membersVisibleToMembers ? " · Roster restricted" : ""
                        }`
                      : thread.participants.find(
                            (participant) => participant.userId !== currentUserId,
                          )?.roles.join(", ") || "Direct message"}
                  </span>
                </div>
                {(() => {
                  const threadActiveCall = activeCalls.find(
                    (call) => call.conversationId === thread.id,
                  );
                  const inThisCall = Boolean(
                    activeCall && activeCall.conversationId === thread.id,
                  );
                  if (inThisCall && activeCall) {
                    return (
                      <div className="messaging-thread-call-actions">
                        <button
                          type="button"
                          className="call-header-button is-live"
                          onClick={() => setCallMinimized((value) => !value)}
                          title={callMinimized ? "Expand active call" : "Minimize active call"}
                        >
                          {activeCall.mode === "VIDEO" ? (
                            <Video size={15} aria-hidden="true" />
                          ) : (
                            <Phone size={15} aria-hidden="true" />
                          )}
                          <span>{callMinimized ? "Show call" : "In call"}</span>
                        </button>
                      </div>
                    );
                  }
                  if (threadActiveCall) {
                    return (
                      <div className="messaging-thread-call-actions">
                        <button
                          type="button"
                          className="call-header-button is-joinable"
                          disabled={callBusy}
                          onClick={() => void acceptCall(threadActiveCall.id)}
                          title={`Join active ${threadActiveCall.mode.toLowerCase()} call`}
                        >
                          {threadActiveCall.mode === "VIDEO" ? (
                            <Video size={15} aria-hidden="true" />
                          ) : (
                            <Phone size={15} aria-hidden="true" />
                          )}
                          <span>Join call</span>
                        </button>
                      </div>
                    );
                  }
                  if (!canSend || (thread.memberCount ?? thread.participants.length) < 2) {
                    return null;
                  }
                  return (
                    <div className="messaging-thread-call-actions">
                      <button
                        type="button"
                        className="call-header-button"
                        disabled={callBusy}
                        onClick={() => void startConversationCall(thread.id, "AUDIO", thread.displayName)}
                        aria-label={`Start audio call in ${thread.displayName}`}
                        title="Start audio call"
                      >
                        <Phone size={15} aria-hidden="true" />
                        <span>Audio</span>
                      </button>
                      <button
                        type="button"
                        className="call-header-button"
                        disabled={callBusy}
                        onClick={() => void startConversationCall(thread.id, "VIDEO", thread.displayName)}
                        aria-label={`Start video call in ${thread.displayName}`}
                        title="Start video call"
                      >
                        <Video size={15} aria-hidden="true" />
                        <span>Video</span>
                      </button>
                    </div>
                  );
                })()}
              </header>

              {requiresApproval && thread.type === "GROUP" ? (
                <p className="messaging-approval-note">
                  <ShieldCheck size={14} /> Group messages you send here are delivered after Peace
                  Forum President approval.
                </p>
              ) : null}

              {thread.type === "GROUP" ? (
                <div className="group-member-tools">
                  <div className="group-member-tools-bar">
                    <button
                      type="button"
                      className={`user-secondary-button group-members-trigger${membersPanelOpen ? " is-active" : ""}`}
                      onClick={() => setMembersPanelOpen((open) => !open)}
                      aria-expanded={membersPanelOpen}
                    >
                      <Users size={13} aria-hidden="true" />
                      <span>Members ({thread.memberCount ?? thread.participants.length})</span>
                    </button>

                    {canSend && thread.canManageGroupPermissions ? (
                      <>
                        <button
                          type="button"
                          className="user-secondary-button"
                          onClick={() => {
                            setAddMemberOpen((open) => !open);
                            setAddMemberError(undefined);
                            if (!recipients) void loadRecipients();
                          }}
                          aria-expanded={addMemberOpen}
                        >
                          <UserPlus size={13} aria-hidden="true" />
                          <span>Add member</span>
                        </button>
                        <label
                          className="group-visibility-toggle"
                          title="Allow all group members to view the participant list"
                        >
                          <input
                            type="checkbox"
                            checked={thread.membersVisibleToMembers}
                            disabled={updatingGroupVisibility}
                            onChange={(event) =>
                              void toggleGroupMembersVisibility(event.target.checked)
                            }
                          />
                          <span>Visible to members</span>
                        </label>
                      </>
                    ) : !thread.canViewMembers ? (
                      <span className="group-visibility-restricted-badge">
                        <Lock size={12} aria-hidden="true" />
                        <span>Member list hidden by admin</span>
                      </span>
                    ) : null}
                  </div>

                  {membersPanelOpen ? (
                    <div className="group-members-panel" role="region" aria-label="Group members">
                      {thread.canManageGroupPermissions ? (
                        <div className="group-members-permission-summary">
                          <span>
                            {thread.membersVisibleToMembers
                              ? "Permission active: All group members can see the participant list."
                              : "Restricted: Only group administrators can view the full participant list."}
                          </span>
                        </div>
                      ) : null}

                      {thread.canViewMembers ? (
                        <ul className="group-members-list">
                          {thread.participants.map((participant) => {
                            const isSelf = participant.userId === currentUserId;
                            return (
                              <li key={participant.userId} className="group-member-row">
                                <span className="messaging-avatar" aria-hidden="true">
                                  <ProfilePhotoImage
                                    userId={participant.id}
                                    hasPhoto={participant.hasPhoto}
                                    name={participant.fullName}
                                    size={32}
                                    fallback={initials(participant.fullName)}
                                  />
                                </span>
                                <span className="group-member-identity">
                                  <strong>
                                    {participant.fullName}
                                    {isSelf ? " (You)" : ""}
                                  </strong>
                                  <span>
                                    @{participant.username}
                                    {participant.roles.length
                                      ? ` · ${participant.roles.join(", ")}`
                                      : ""}
                                  </span>
                                </span>
                                {participant.isAdmin ? (
                                  <span className="group-member-role-label">Group admin</span>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <div className="group-members-hidden-notice">
                          <Lock size={15} aria-hidden="true" />
                          <div>
                            <strong>Member list is restricted</strong>
                            <p>
                              Only group administrators currently have permission to view who is in{" "}
                              {thread.displayName}.
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : null}

                  {addMemberOpen && canSend && thread.canManageGroupPermissions ? (
                    <div className="group-member-picker">
                      {addMemberError ? (
                        <ReadableErrorAlert message={addMemberError} />
                      ) : null}
                      <div className="group-member-options">
                        {(recipients?.recipients ?? [])
                          .filter(
                            (recipient) =>
                              !thread.participants.some(
                                (participant) => participant.userId === recipient.id,
                              ),
                          )
                          .map((recipient) => (
                            <label key={recipient.id} className="messaging-recipient">
                              <input
                                type="checkbox"
                                checked={selectedNewMembers.includes(recipient.id)}
                                onChange={() =>
                                  setSelectedNewMembers((current) =>
                                    current.includes(recipient.id)
                                      ? current.filter((id) => id !== recipient.id)
                                      : [...current, recipient.id],
                                  )
                                }
                              />
                              <span>
                                <strong>{recipient.fullName}</strong>
                                <span className="user-table-secondary">@{recipient.username}</span>
                              </span>
                            </label>
                          ))}
                        {(recipients?.recipients ?? []).every((recipient) =>
                          thread.participants.some((participant) => participant.userId === recipient.id),
                        ) ? (
                          <p className="messaging-empty">Every available recipient is already a member.</p>
                        ) : null}
                      </div>
                      <div className="user-dialog-actions">
                        <button
                          type="button"
                          className="user-secondary-button"
                          onClick={() => {
                            setAddMemberOpen(false);
                            setSelectedNewMembers([]);
                          }}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="user-primary-button"
                          onClick={() => void addGroupMembers()}
                          disabled={addingMembers || selectedNewMembers.length === 0}
                        >
                          {addingMembers ? "Adding…" : `Add ${selectedNewMembers.length || ""} member${selectedNewMembers.length === 1 ? "" : "s"}`}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeCall && activeCall.conversationId === thread.id ? (
                <MessagingCallStage
                  call={activeCall}
                  currentUserId={currentUserId}
                  localStream={localStream}
                  remoteStreams={remoteStreams}
                  peerStates={peerStates}
                  audioEnabled={audioEnabled}
                  videoEnabled={videoEnabled}
                  elapsedSeconds={elapsedSeconds}
                  minimized={callMinimized}
                  notice={callNotice}
                  onDismissNotice={dismissNotice}
                  onToggleMinimized={() => setCallMinimized((value) => !value)}
                  onToggleAudio={() => void toggleAudio()}
                  onToggleVideo={() => void toggleVideo()}
                  onLeave={() => void leaveActiveCall()}
                />
              ) : (() => {
                const ongoingInThread = activeCalls.find(
                  (call) => call.conversationId === thread.id,
                );
                if (!ongoingInThread) return null;
                const selfStatus = ongoingInThread.participants.find(
                  (participant) => participant.userId === currentUserId,
                )?.status;
                if (selfStatus === "RINGING") return null;
                return (
                  <ActiveConversationCallPrompt
                    call={ongoingInThread}
                    busy={callBusy}
                    onJoin={(callId, audioOnly) => void acceptCall(callId, audioOnly)}
                  />
                );
              })()}

              <div className="messaging-messages">
                {loadingThread ? (
                  <p className="messaging-empty">Loading messages…</p>
                ) : threadTimeline.length === 0 ? (
                  <p className="messaging-empty">
                    No messages or calls yet. Say hello or start a call.
                  </p>
                ) : (
                  threadTimeline.map((item) => {
                    if (item.kind === "call") {
                      const { call } = item;
                      return (
                        <div
                          key={`call-${call.callId}`}
                          className={`messaging-call-event is-${call.outcome.toLowerCase()}`}
                        >
                          <span className="messaging-call-event-icon" aria-hidden="true">
                            {call.mode === "VIDEO" ? <Video size={14} /> : <Phone size={14} />}
                          </span>
                          <div className="messaging-call-event-copy">
                            <strong>
                              {call.mode === "VIDEO" ? "Video call" : "Audio call"} ·{" "}
                              <span>{formatCallOutcome(call)}</span>
                            </strong>
                            <span>
                              Started by{" "}
                              {call.startedByUserId === currentUserId ? "you" : call.startedByName} ·{" "}
                              <time dateTime={call.startedAt}>{formatTime(call.startedAt)}</time>
                            </span>
                          </div>
                        </div>
                      );
                    }

                    const { message } = item;
                    const own = message.sender.id === currentUserId;
                    const others = thread.participants.filter(
                      (participant) => participant.userId !== currentUserId,
                    );
                    const readByAll =
                      others.length > 0 &&
                      others.every(
                        (participant) =>
                          participant.lastReadAt &&
                          new Date(participant.lastReadAt) >= new Date(message.createdAt),
                      );
                    return (
                      <div
                        key={message.id}
                        className={`messaging-message${own ? " is-own" : ""}`}
                      >
                        {!own && thread.type === "GROUP" ? (
                          <span className="messaging-sender">{message.sender.fullName}</span>
                        ) : null}
                        <div className="messaging-bubble">
                          {message.replyTo ? (
                            <div className="messaging-reply-quote">
                              <strong>{message.replyTo.sender.fullName}</strong>
                              <span>{message.replyTo.body}</span>
                            </div>
                          ) : null}
                          {message.body ? <p>{message.body}</p> : null}
                          {message.attachments.length > 0 ? (
                            <div className="messaging-attachments">
                              {message.attachments.map((attachment) =>
                                attachment.mimeType.startsWith("image/") ? (
                                  <a
                                    key={attachment.id}
                                    href={`/api/messaging/attachments/${attachment.id}`}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element -- authenticated attachment stream */}
                                    <img
                                      src={`/api/messaging/attachments/${attachment.id}`}
                                      alt={attachment.fileName}
                                      className="messaging-image"
                                    />
                                  </a>
                                ) : (
                                  <a
                                    key={attachment.id}
                                    className="messaging-file"
                                    href={`/api/messaging/attachments/${attachment.id}`}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    <Paperclip size={14} />
                                    <span>{attachment.fileName}</span>
                                    <span className="messaging-file-size">
                                      {formatBytes(attachment.size)}
                                    </span>
                                  </a>
                                ),
                              )}
                            </div>
                          ) : null}
                          <span className="messaging-meta">
                            <time dateTime={message.createdAt}>
                              {formatTime(message.createdAt)}
                            </time>
                            {own ? (
                              message.status === "PENDING" ? (
                                <span className="messaging-status">Pending approval</span>
                              ) : message.status === "REJECTED" ? (
                                <span className="messaging-status is-rejected">Rejected</span>
                              ) : message.status === "RETURNED" ? (
                                <span className="messaging-status is-returned">Returned</span>
                              ) : (
                                <span
                                  className={`messaging-status${readByAll ? " is-read" : ""}`}
                                  title={readByAll ? "Read" : "Sent"}
                                >
                                  <CheckCheck size={13} />
                                </span>
                              )
                            ) : null}
                          </span>
                          {message.status === "REJECTED" || message.status === "RETURNED" ? (
                            message.approvalReason ? (
                              <span className="messaging-decision-reason">
                                {message.approvalReason}
                              </span>
                            ) : null
                          ) : null}
                        </div>
                        <button
                          type="button"
                          className="messaging-reply-button"
                          onClick={() => setReplyTo(message)}
                          aria-label={`Reply to ${message.sender.fullName}`}
                        >
                          <CornerUpLeft size={13} /> Reply
                        </button>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              <form className="messaging-composer" onSubmit={sendMessage}>
                {replyTo ? (
                  <div className="messaging-composer-reply">
                    <div>
                      <strong>Replying to {replyTo.sender.fullName}</strong>
                      <span>{replyTo.body}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      aria-label="Cancel reply"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : null}
                {attachments.length > 0 ? (
                  <div className="messaging-attachment-drafts">
                    {attachments.map((attachment, index) => (
                      <span key={`${attachment.fileName}-${index}`}>
                        <Paperclip size={12} /> {attachment.fileName}
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((current) =>
                              current.filter((_, position) => position !== index),
                            )
                          }
                          aria-label={`Remove ${attachment.fileName}`}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="messaging-composer-row">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept={attachmentTypes}
                    hidden
                    onChange={(event) => void addAttachments(event.target.files)}
                  />
                  <button
                    type="button"
                    className="user-icon-button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={!canSend || attachments.length >= 5}
                    aria-label="Attach files"
                    title="Attach files"
                  >
                    <Paperclip size={18} />
                  </button>
                  <textarea
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        void submitDraftMessage();
                      }
                    }}
                    rows={1}
                    maxLength={5000}
                    placeholder={
                      canSend ? "Write a message…" : "You do not have permission to send messages."
                    }
                    disabled={!canSend}
                    aria-label="Message"
                  />
                  <button
                    type="submit"
                    className="user-primary-button"
                    disabled={!canSend || sending || (!draft.trim() && attachments.length === 0)}
                  >
                    <Send size={15} /> {sending ? "Sending…" : "Send"}
                  </button>
                </div>
              </form>
            </>
          ) : (
            <div className="messaging-placeholder">
              <MessageSquarePlus size={38} aria-hidden="true" />
              <h2>Select a conversation</h2>
              <p>Choose a conversation from the list or start a new one.</p>
              {canSend ? (
                <button type="button" className="user-primary-button" onClick={openCompose}>
                  <MessageSquarePlus size={15} /> New conversation
                </button>
              ) : (
                <p className="messaging-empty">
                  Your current role permissions allow reading messages only.
                </p>
              )}
            </div>
          )}
        </section>
      </div>

      {composeOpen ? (
        <div
          className="user-dialog-backdrop"
          onMouseDown={() => {
            if (!creating) setComposeOpen(false);
          }}
        >
          <div
            className="user-dialog messaging-compose-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="messaging-compose-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="user-dialog-header messaging-compose-header">
              <div>
                <h2 id="messaging-compose-title">New conversation</h2>
                <p className="messaging-compose-subtitle">
                  Start a private 1-on-1 message or set up a named group discussion.
                </p>
              </div>
              <button
                className="user-icon-button"
                type="button"
                onClick={() => setComposeOpen(false)}
                disabled={creating}
                aria-label="Close new conversation dialog"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </header>

            <form className="messaging-compose-form" onSubmit={createConversation}>
              <div className="messaging-compose-body">
                {composeError ? (
                  <div className="user-alert is-error messaging-compose-alert" role="alert">
                    {composeError}
                  </div>
                ) : null}

                <section className="messaging-compose-section" aria-label="Conversation type">
                  <div className="messaging-compose-mode-grid" role="radiogroup" aria-label="Conversation mode">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!groupMode}
                      className={`messaging-compose-mode-card${!groupMode ? " is-active" : ""}`}
                      onClick={() => switchComposeMode(false)}
                    >
                      <span className="messaging-compose-mode-icon">
                        <User size={16} aria-hidden="true" />
                      </span>
                      <span className="messaging-compose-mode-copy">
                        <strong>Direct message</strong>
                        <small>Private 1-on-1 chat with one person</small>
                      </span>
                      <span className="messaging-compose-mode-check" aria-hidden="true">
                        {!groupMode ? <Check size={14} /> : null}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="radio"
                      aria-checked={groupMode}
                      className={`messaging-compose-mode-card${groupMode ? " is-active" : ""}`}
                      onClick={() => switchComposeMode(true)}
                    >
                      <span className="messaging-compose-mode-icon">
                        <Users size={16} aria-hidden="true" />
                      </span>
                      <span className="messaging-compose-mode-copy">
                        <strong>Group conversation</strong>
                        <small>Discuss with two or more team members</small>
                      </span>
                      <span className="messaging-compose-mode-check" aria-hidden="true">
                        {groupMode ? <Check size={14} /> : null}
                      </span>
                    </button>
                  </div>
                </section>

                {groupMode ? (
                  <section className="messaging-compose-section">
                    <label htmlFor="messaging-group-title-input" className="messaging-compose-label">
                      Group name
                    </label>
                    <input
                      id="messaging-group-title-input"
                      className="messaging-compose-input"
                      value={groupTitle}
                      onChange={(event) => {
                        setGroupTitle(event.target.value);
                        if (composeError) setComposeError(undefined);
                      }}
                      placeholder="e.g., Campus Peace Committee"
                      maxLength={120}
                      required
                    />
                    <label className="messaging-compose-visibility-toggle">
                      <input
                        type="checkbox"
                        checked={groupMembersVisible}
                        onChange={(event) => setGroupMembersVisible(event.target.checked)}
                      />
                      <span className="messaging-compose-visibility-copy">
                        <strong>Visible to group members</strong>
                        <small>
                          Allow all group members to view the full member list. Turn off to limit roster access to group administrators.
                        </small>
                      </span>
                    </label>
                  </section>
                ) : null}

                <section className="messaging-compose-section" aria-label="Participants">
                  <div className="messaging-compose-section-head">
                    <span className="messaging-compose-label">
                      {groupMode ? "Group members" : "Recipient"}
                    </span>
                    <span className="messaging-compose-count">
                      {availableRecipients.length} available
                    </span>
                  </div>

                  <div className="messaging-selected-strip" aria-label="Selected participants">
                    <span className="messaging-selected-member is-locked" title="You are automatically included and cannot be removed">
                      <Lock size={12} aria-hidden="true" />
                      <span>You ({currentUser?.fullName ?? "Creator"}) · Auto-selected</span>
                    </span>
                    {selectedRecipientObjects.map((person) => (
                      <span key={person.id} className="messaging-selected-member">
                        <span>{person.fullName}</span>
                        <button
                          type="button"
                          onClick={() => toggleRecipient(person.id)}
                          aria-label={`Remove ${person.fullName}`}
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>

                  <div className="messaging-recipient-search-box">
                    <Search size={14} className="messaging-recipient-search-icon" aria-hidden="true" />
                    <input
                      type="search"
                      value={recipientSearch}
                      onChange={(event) => setRecipientSearch(event.target.value)}
                      placeholder="Search by name, username, or role…"
                      aria-label="Search recipients"
                    />
                    {recipientSearch ? (
                      <button
                        type="button"
                        className="messaging-recipient-search-clear"
                        onClick={() => setRecipientSearch("")}
                        aria-label="Clear recipient search"
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  {recipients && !recipients.canBroadcast && !recipients.requiresApproval ? (
                    <p className="messaging-compose-note">
                      Your role may message Peace Forum executives only.
                    </p>
                  ) : null}
                  {recipients?.requiresApproval ? (
                    <p className="messaging-compose-note">
                      Group broadcasts you start need Peace Forum President approval before delivery.
                    </p>
                  ) : null}

                  <div className="messaging-recipient-list">
                    <label
                      className="messaging-recipient is-self-disabled"
                      title="Automatically included as the conversation creator"
                    >
                      <input
                        type="checkbox"
                        checked
                        disabled
                        aria-label="You (automatically selected and disabled)"
                      />
                      <span className="messaging-avatar" aria-hidden="true">
                        <ProfilePhotoImage
                          userId={currentUser?.id ?? currentUserId}
                          hasPhoto={currentUser?.hasPhoto}
                          name={currentUser?.fullName ?? "You"}
                          size={32}
                          previewable={false}
                          fallback={initials(currentUser?.fullName ?? "You")}
                        />
                      </span>
                      <span className="messaging-recipient-info">
                        <strong>{currentUser?.fullName ?? "You"} (You)</strong>
                        <span className="user-table-secondary">
                          {currentUser?.roles?.length
                            ? `${currentUser.roles.join(", ")} · `
                            : ""}
                          Automatically selected
                        </span>
                      </span>
                      <span className="messaging-recipient-meta">Included</span>
                    </label>

                    {!recipients ? (
                      <p className="messaging-empty">Loading recipients…</p>
                    ) : filteredRecipients.length === 0 ? (
                      <p className="messaging-empty">No matching recipients.</p>
                    ) : (
                      filteredRecipients.map((recipient) => {
                        const isSelected = selectedRecipients.includes(recipient.id);
                        const hasExistingDirect =
                          !groupMode && existingDirectRecipientIds.has(recipient.id);
                        return (
                          <label
                            key={recipient.id}
                            className={`messaging-recipient${isSelected ? " is-selected" : ""}`}
                          >
                            <input
                              type={groupMode ? "checkbox" : "radio"}
                              name={groupMode ? undefined : "direct-recipient"}
                              checked={isSelected}
                              onChange={() => toggleRecipient(recipient.id)}
                            />
                            <span className="messaging-avatar" aria-hidden="true">
                              <ProfilePhotoImage
                                userId={recipient.id}
                                hasPhoto={recipient.hasPhoto}
                                name={recipient.fullName}
                                size={32}
                                previewable={false}
                                fallback={initials(recipient.fullName)}
                              />
                            </span>
                            <span className="messaging-recipient-info">
                              <strong>{recipient.fullName}</strong>
                              <span className="user-table-secondary">
                                @{recipient.username} · {recipient.roles.join(", ")}
                              </span>
                            </span>
                            {hasExistingDirect ? (
                              <span className="messaging-recipient-meta">Existing chat</span>
                            ) : null}
                          </label>
                        );
                      })
                    )}
                  </div>
                </section>
              </div>

              <footer className="messaging-compose-footer">
                <div className="messaging-compose-summary">
                  {!groupMode
                    ? selectedRecipientObjects[0]
                      ? `Direct chat with ${selectedRecipientObjects[0].fullName}`
                      : "Select 1 person to start a direct chat"
                    : selectedRecipients.length < 2
                      ? `Select at least ${2 - selectedRecipients.length} more member${2 - selectedRecipients.length === 1 ? "" : "s"}`
                      : !groupTitle.trim()
                        ? `Enter a group name (${selectedRecipients.length + 1} members incl. you)`
                        : `Ready · "${groupTitle.trim()}" (${selectedRecipients.length + 1} members incl. you)`}
                </div>
                <div className="messaging-compose-actions">
                  <button
                    className="user-secondary-button"
                    type="button"
                    onClick={() => setComposeOpen(false)}
                    disabled={creating}
                  >
                    Cancel
                  </button>
                  <button
                    className="user-primary-button"
                    type="submit"
                    disabled={
                      creating ||
                      (!groupMode && selectedRecipients.length !== 1) ||
                      (groupMode && (selectedRecipients.length < 2 || !groupTitle.trim()))
                    }
                  >
                    {creating ? (
                      <>
                        <Loader2 size={14} className="case-export-spin" aria-hidden="true" />
                        Starting…
                      </>
                    ) : groupMode ? (
                      "Create group"
                    ) : (
                      "Start chat"
                    )}
                  </button>
                </div>
              </footer>
            </form>
          </div>
        </div>
      ) : null}

      <CallPermissionDialog
        prompt={permissionPrompt}
        onAllow={() => void confirmCallPermission(false)}
        onJoinListenOnly={() => void confirmCallPermission(true)}
        onCancel={cancelCallPermission}
      />
    </div>
  );
}
