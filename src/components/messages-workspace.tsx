"use client";

import {
  ArrowLeft,
  CheckCheck,
  CornerUpLeft,
  MessageSquarePlus,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ClickableProfileAvatar } from "./profile-image-preview";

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
  createdAt: string;
  updatedAt: string;
  lastMessage: ChatMessage | null;
  unreadCount: number;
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
  messages: ChatMessage[];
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
    throw new Error(result?.error ?? "The request could not be completed.");
  }
  if (!result) throw new Error("The server returned an invalid response.");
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

export function MessagesWorkspace({ currentUserId }: { currentUserId: string }) {
  const searchParams = useSearchParams();
  const requestedConversationId = searchParams.get("conversationId");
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

  const [composeOpen, setComposeOpen] = useState(false);
  const [recipients, setRecipients] = useState<RecipientList | null>(null);
  const [recipientSearch, setRecipientSearch] = useState("");
  const [selectedRecipients, setSelectedRecipients] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState("");
  const [groupMode, setGroupMode] = useState(false);
  const [creating, setCreating] = useState(false);
  const [composeError, setComposeError] = useState<string>();

  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [approvalReasons, setApprovalReasons] = useState<Record<string, string>>({});
  const [approvalBusy, setApprovalBusy] = useState<string>();

  const canSend = list?.canSend ?? false;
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

  const loadThread = useCallback(async (conversationId: string) => {
    setLoadingThread(true);
    try {
      const data = await apiJson<ConversationThread>(
        `/api/messaging/conversations/${conversationId}`,
      );
      setThread(data);
      setMobileView("thread");
      setError(undefined);
      await apiJson(`/api/messaging/conversations/${conversationId}/read`, {
        method: "PATCH",
        body: JSON.stringify({}),
      }).catch(() => undefined);
      await loadConversations();
      window.setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ block: "end" });
      }, 30);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to open this conversation.");
    } finally {
      setLoadingThread(false);
    }
  }, [loadConversations]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadConversations(), 0);
    return () => window.clearTimeout(timer);
  }, [loadConversations]);

  useEffect(() => {
    if (!requestedConversationId) return;
    if (thread?.id === requestedConversationId) return;
    const timer = window.setTimeout(() => void loadThread(requestedConversationId), 0);
    return () => window.clearTimeout(timer);
  }, [requestedConversationId, thread?.id, loadThread]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadConversations();
      if (thread) {
        apiJson<ConversationThread>(`/api/messaging/conversations/${thread.id}`)
          .then((data) => setThread(data))
          .catch(() => undefined);
      }
    }, 15000);
    return () => window.clearInterval(timer);
  }, [loadConversations, thread]);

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

  function openCompose() {
    setComposeOpen(true);
    setComposeError(undefined);
    setSelectedRecipients([]);
    setGroupTitle("");
    setGroupMode(false);
    setRecipientSearch("");
    if (!recipients) void loadRecipients();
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

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!thread) return;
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

  const filteredRecipients = (recipients?.recipients ?? []).filter((recipient) => {
    const term = recipientSearch.trim().toLowerCase();
    if (!term) return true;
    return (
      recipient.fullName.toLowerCase().includes(term) ||
      recipient.username.toLowerCase().includes(term) ||
      recipient.roles.some((role) => role.toLowerCase().includes(term))
    );
  });

  function toggleRecipient(id: string) {
    setSelectedRecipients((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  return (
    <div className="messaging-workspace">
      {error ? (
        <div className="user-alert is-error" role="alert">
          {error}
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
                onClick={() => void loadConversations()}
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
                  title="Start a conversation"
                >
                  <MessageSquarePlus size={15} /> New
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
                  <div
                    key={conversation.id}
                    role="button"
                    tabIndex={0}
                    className={`messaging-conversation${
                      thread?.id === conversation.id ? " is-active" : ""
                    }`}
                    onClick={() => void loadThread(conversation.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        void loadThread(conversation.id);
                      }
                    }}
                  >
                    <span
                      className="messaging-avatar"
                      onClick={(event) => {
                        if (other?.hasPhoto) event.stopPropagation();
                      }}
                    >
                      {conversation.type === "GROUP" ? (
                        <Users size={18} aria-hidden="true" />
                      ) : other?.hasPhoto ? (
                        <ClickableProfileAvatar
                          src={`/api/messaging/participants/${other.userId}/photo`}
                          name={other.fullName}
                          subtitle={other.roles.join(", ")}
                          size={38}
                          fallbackText={initials(other.fullName)}
                        />
                      ) : (
                        initials(other?.fullName ?? conversation.displayName)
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
                          {conversation.lastMessage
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
                  </div>
                );
              })
            )}
          </div>
        </aside>

        <section className="messaging-thread" aria-label="Conversation">
          {thread ? (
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
                {(() => {
                  const other =
                    thread.type === "DIRECT"
                      ? thread.participants.find(
                          (participant) => participant.userId !== currentUserId,
                        )
                      : undefined;
                  if (thread.type === "DIRECT" && other?.hasPhoto) {
                    return (
                      <ClickableProfileAvatar
                        src={`/api/messaging/participants/${other.userId}/photo`}
                        name={other.fullName}
                        subtitle={other.roles.join(", ")}
                        size={38}
                        fallbackText={initials(other.fullName)}
                      />
                    );
                  }
                  return (
                    <span className="messaging-avatar" aria-hidden="true">
                      {thread.type === "GROUP" ? (
                        <Users size={18} />
                      ) : (
                        initials(other?.fullName ?? thread.displayName)
                      )}
                    </span>
                  );
                })()}
                <div className="messaging-thread-title">
                  <strong>{thread.displayName}</strong>
                  <span>
                    {thread.type === "GROUP"
                      ? `${thread.participants.length} members`
                      : thread.participants.find(
                            (participant) => participant.userId !== currentUserId,
                          )?.roles.join(", ") || "Direct message"}
                  </span>
                </div>
              </header>

              {requiresApproval && thread.type === "GROUP" ? (
                <p className="messaging-approval-note">
                  <ShieldCheck size={14} /> Group messages you send here are delivered after Peace
                  Forum President approval.
                </p>
              ) : null}

              <div className="messaging-messages">
                {loadingThread ? (
                  <p className="messaging-empty">Loading messages…</p>
                ) : thread.messages.length === 0 ? (
                  <p className="messaging-empty">
                    No messages yet. Say hello to start the conversation.
                  </p>
                ) : (
                  thread.messages.map((message) => {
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
              ) : null}
            </div>
          )}
        </section>
      </div>

      {composeOpen ? (
        <div className="user-dialog-backdrop">
          <div className="user-dialog messaging-compose-dialog" role="dialog" aria-modal="true" aria-label="New conversation">
            <div className="user-dialog-header">
              <h2>New conversation</h2>
              <button
                className="user-icon-button"
                type="button"
                onClick={() => setComposeOpen(false)}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <form className="user-form" onSubmit={createConversation}>
              <div className="messaging-compose-mode">
                <button
                  type="button"
                  className={!groupMode ? "is-active" : undefined}
                  onClick={() => setGroupMode(false)}
                >
                  Direct message
                </button>
                <button
                  type="button"
                  className={groupMode ? "is-active" : undefined}
                  onClick={() => setGroupMode(true)}
                >
                  Group
                </button>
              </div>
              {groupMode ? (
                <label>
                  Group name
                  <input
                    value={groupTitle}
                    onChange={(event) => setGroupTitle(event.target.value)}
                    maxLength={120}
                    required
                  />
                </label>
              ) : null}
              <div className="messaging-recipient-search">
                <Search size={14} aria-hidden="true" />
                <input
                  type="search"
                  value={recipientSearch}
                  onChange={(event) => setRecipientSearch(event.target.value)}
                  placeholder="Search recipients"
                  aria-label="Search recipients"
                />
              </div>
              {recipients && !recipients.canBroadcast && !recipients.requiresApproval ? (
                <p className="user-field-hint">
                  Your role may message Peace Forum executives only.
                </p>
              ) : null}
              {recipients?.requiresApproval ? (
                <p className="user-field-hint">
                  Group broadcasts you start need Peace Forum President approval before delivery.
                </p>
              ) : null}
              <div className="messaging-recipient-list">
                {!recipients ? (
                  <p className="messaging-empty">Loading recipients…</p>
                ) : filteredRecipients.length === 0 ? (
                  <p className="messaging-empty">No matching recipients.</p>
                ) : (
                  filteredRecipients.map((recipient) => (
                    <label key={recipient.id} className="messaging-recipient">
                      <input
                        type="checkbox"
                        checked={selectedRecipients.includes(recipient.id)}
                        onChange={() => toggleRecipient(recipient.id)}
                      />
                      {recipient.hasPhoto ? (
                        <ClickableProfileAvatar
                          src={`/api/messaging/participants/${recipient.id}/photo`}
                          name={recipient.fullName}
                          subtitle={recipient.roles.join(", ")}
                          size={34}
                          fallbackText={initials(recipient.fullName)}
                        />
                      ) : (
                        <span className="messaging-avatar" aria-hidden="true">
                          {initials(recipient.fullName)}
                        </span>
                      )}
                      <span>
                        <strong>{recipient.fullName}</strong>
                        <span className="user-table-secondary">
                          {recipient.roles.join(", ")}
                        </span>
                      </span>
                    </label>
                  ))
                )}
              </div>
              {selectedRecipients.length > 0 ? (
                <p className="user-field-hint">{selectedRecipients.length} selected</p>
              ) : null}
              {composeError ? <p className="user-alert is-error">{composeError}</p> : null}
              <div className="user-dialog-actions">
                <button
                  className="user-secondary-button"
                  type="button"
                  onClick={() => setComposeOpen(false)}
                  disabled={creating}
                >
                  Cancel
                </button>
                <button className="user-primary-button" type="submit" disabled={creating}>
                  {creating ? "Starting…" : "Start conversation"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
