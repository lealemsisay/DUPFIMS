"use client";

import { Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { RowActionMenu } from "./row-action-menu";

type Person = { id: string; fullName: string; username: string };
type MessageItem = {
  id: string;
  subject: string;
  body: string;
  readAt: string | null;
  createdAt: string;
  sender: Person;
  recipient: Person;
};
type Recipient = Person & { roles: string[] };
type ListResult = {
  items: MessageItem[];
  total: number;
  unread: number;
  page: number;
  pageSize: number;
};

async function messageRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    cache: "no-store",
  });
  const result = (await response.json().catch(() => null)) as
    | ({ error?: string } & T)
    | null;
  if (!response.ok) {
    throw new Error(result?.error ?? `Request failed (${response.status}).`);
  }
  if (!result) throw new Error("The server returned an invalid response.");
  return result;
}

export function MessagesWorkspace({ currentUserId }: { currentUserId: string }) {
  const [box, setBox] = useState<"inbox" | "sent">("inbox");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<ListResult>();
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [canSend, setCanSend] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [composeOpen, setComposeOpen] = useState(false);
  const [form, setForm] = useState({ recipientId: "", subject: "", body: "" });
  const [sending, setSending] = useState(false);
  const [viewing, setViewing] = useState<MessageItem>();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [result, people] = await Promise.all([
        messageRequest<ListResult>(`/api/messages?box=${box}&page=${page}`),
        messageRequest<{ canSend: boolean; recipients: Recipient[] }>(
          "/api/messages/recipients",
        ),
      ]);
      setList(result);
      setCanSend(people.canSend);
      setRecipients(people.recipients);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load messages.");
    } finally {
      setLoading(false);
    }
  }, [box, page]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function openCompose(prefill?: { recipientId: string; subject: string }) {
    setForm({
      recipientId: prefill?.recipientId ?? recipients[0]?.id ?? "",
      subject: prefill?.subject ?? "",
      body: "",
    });
    setError("");
    setViewing(undefined);
    setComposeOpen(true);
  }

  async function openMessage(item: MessageItem) {
    setError("");
    try {
      setViewing(await messageRequest<MessageItem>(`/api/messages/${encodeURIComponent(item.id)}`));
      if (item.recipient.id === currentUserId && !item.readAt) void load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to open message.");
    }
  }

  async function setRead(item: MessageItem, read: boolean) {
    setError("");
    try {
      await messageRequest(`/api/messages/${encodeURIComponent(item.id)}/read`, {
        method: "PATCH",
        body: JSON.stringify({ read }),
      });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update message.");
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSending(true);
    setError("");
    setNotice("");
    try {
      await messageRequest("/api/messages", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setComposeOpen(false);
      setNotice("Message sent.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to send message.");
    } finally {
      setSending(false);
    }
  }

  const totalPages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;

  return (
    <section className="user-management" aria-labelledby="messages-title">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="messages-title">Messages</h1>
          <p>
            Your university messages.{" "}
            {list && list.unread > 0 ? `${list.unread} unread.` : "No unread messages."}
          </p>
        </div>
        {canSend ? (
          <button className="user-primary-button" type="button" onClick={() => openCompose()}>
            <Plus size={16} aria-hidden="true" />
            New message
          </button>
        ) : null}
      </div>

      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <button
          type="button"
          className={box === "inbox" ? "user-primary-button" : "user-secondary-button"}
          onClick={() => { setPage(1); setBox("inbox"); }}
        >
          Inbox
        </button>
        <button
          type="button"
          className={box === "sent" ? "user-primary-button" : "user-secondary-button"}
          onClick={() => { setPage(1); setBox("sent"); }}
        >
          Sent
        </button>
      </div>

      {error && !composeOpen ? <p className="user-alert is-error" role="alert">{error}</p> : null}
      {notice ? <p className="user-alert is-success" role="status">{notice}</p> : null}

      <section className="user-list-card" aria-label="Messages">
        <div className="user-table-wrap">
          <table className="user-table">
            <thead>
              <tr>
                <th scope="col">{box === "inbox" ? "From" : "To"}</th>
                <th scope="col">Subject</th>
                <th scope="col">Date</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="user-table-message">Loading messages…</td></tr>
              ) : !list || list.items.length === 0 ? (
                <tr><td colSpan={5} className="user-table-message">
                  {box === "inbox" ? "Your inbox is empty." : "You have not sent any messages."}
                </td></tr>
              ) : list.items.map((item) => {
                const unread = box === "inbox" && !item.readAt;
                return (
                  <tr key={item.id}>
                    <td>{box === "inbox" ? item.sender.fullName : item.recipient.fullName}</td>
                    <td>{unread ? <strong>{item.subject}</strong> : item.subject}</td>
                    <td>{new Date(item.createdAt).toLocaleString()}</td>
                    <td>
                      <span className={`user-status ${unread ? "user-status-active" : "user-status-inactive"}`}>
                        {box === "sent" ? (item.readAt ? "READ" : "DELIVERED") : unread ? "UNREAD" : "READ"}
                      </span>
                    </td>
                    <td>
                      <RowActionMenu
                        label={item.subject}
                        actions={[
                          { label: "Open message", onSelect: () => void openMessage(item) },
                          ...(box === "inbox"
                            ? [{
                                label: item.readAt ? "Mark as unread" : "Mark as read",
                                onSelect: () => void setRead(item, !item.readAt),
                              }]
                            : []),
                        ]}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="user-dialog-actions" style={{ padding: 12 }}>
          <button className="user-secondary-button" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {totalPages}</span>
          <button className="user-secondary-button" type="button" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </section>

      {composeOpen ? (
        <div className="user-dialog-backdrop" onMouseDown={() => setComposeOpen(false)}>
          <section className="user-dialog" role="dialog" aria-modal="true" aria-labelledby="compose-title" onMouseDown={(event) => event.stopPropagation()}>
            <header className="user-dialog-header">
              <h2 id="compose-title">New message</h2>
              <button type="button" className="user-icon-button" onClick={() => setComposeOpen(false)} aria-label="Close dialog">×</button>
            </header>
            <form className="user-form" onSubmit={send}>
              <label>To
                <select required value={form.recipientId} onChange={(event) => setForm({ ...form, recipientId: event.target.value })}>
                  {recipients.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.fullName} ({person.roles.join(", ")})
                    </option>
                  ))}
                </select>
              </label>
              <label>Subject<input required maxLength={200} value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })} /></label>
              <label>Message<textarea required rows={7} maxLength={5000} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} /></label>
              {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
              <div className="user-dialog-actions">
                <button type="button" className="user-secondary-button" onClick={() => setComposeOpen(false)}>Cancel</button>
                <button type="submit" className="user-primary-button" disabled={sending}>{sending ? "Sending…" : "Send"}</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {viewing ? (
        <div className="user-dialog-backdrop" onMouseDown={() => setViewing(undefined)}>
          <section className="user-dialog" role="dialog" aria-modal="true" aria-labelledby="message-view-title" onMouseDown={(event) => event.stopPropagation()}>
            <header className="user-dialog-header">
              <h2 id="message-view-title">{viewing.subject}</h2>
              <button type="button" className="user-icon-button" onClick={() => setViewing(undefined)} aria-label="Close dialog">×</button>
            </header>
            <dl className="user-detail-grid">
              <div><dt>From</dt><dd>{viewing.sender.fullName}</dd></div>
              <div><dt>To</dt><dd>{viewing.recipient.fullName}</dd></div>
              <div><dt>Sent</dt><dd>{new Date(viewing.createdAt).toLocaleString()}</dd></div>
            </dl>
            <p style={{ whiteSpace: "pre-wrap", margin: "12px 0" }}>{viewing.body}</p>
            <div className="user-dialog-actions">
              {canSend && viewing.sender.id !== currentUserId ? (
                <button
                  type="button"
                  className="user-primary-button"
                  onClick={() =>
                    openCompose({
                      recipientId: viewing.sender.id,
                      subject: viewing.subject.startsWith("Re: ") ? viewing.subject : `Re: ${viewing.subject}`,
                    })
                  }
                >
                  Reply
                </button>
              ) : null}
              <button type="button" className="user-secondary-button" onClick={() => setViewing(undefined)}>Close</button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}