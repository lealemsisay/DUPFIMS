"use client";

import { Bell, Check, CheckCheck, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type NotificationItem = {
  id: string;
  title: string;
  message: string | null;
  readAt: string | null;
  createdAt: string;
};

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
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

function notifyShellBadgeChanged() {
  window.dispatchEvent(new CustomEvent("dupfims:notifications-updated"));
}

// Choose where a notification should lead, based on its wording.
function targetFor(notification: NotificationItem) {
  const text = `${notification.title} ${notification.message ?? ""}`.toLowerCase();
  if (text.includes("information")) {
    return { href: "/dashboard/information", label: "Open Information Flow" };
  }
  if (text.includes("case")) {
    return { href: "/dashboard/cases", label: "Open Cases" };
  }
  if (text.includes("student")) {
    return { href: "/dashboard/students", label: "Open Students" };
  }
  if (text.includes("awaiting approval")) {
    return { href: "/dashboard/account-approvals", label: "Open Account Approvals" };
  }
  if (text.includes("account")) {
    return { href: "/dashboard/account-requests", label: "Open Account Requests" };
  }
  return null;
}

export function NotificationsWorkspace() {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (background = false) => {
    if (background) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError("");
    try {
      const result = await requestJson<{ notifications: NotificationItem[] }>(
        "/api/notifications",
      );
      setNotifications(result.notifications);
      notifyShellBadgeChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load notifications.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function setRead(notification: NotificationItem, read: boolean) {
    setError("");
    setNotice("");
    setBusyId(notification.id);
    try {
      await requestJson(
        `/api/notifications/${encodeURIComponent(notification.id)}/read`,
        { method: "PATCH", body: JSON.stringify({ read }) },
      );
      const nextReadAt = read ? new Date().toISOString() : null;
      setNotifications((current) =>
        current.map((item) =>
          item.id === notification.id ? { ...item, readAt: nextReadAt } : item,
        ),
      );
      notifyShellBadgeChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update notification.");
    } finally {
      setBusyId(null);
    }
  }

  async function markAllRead() {
    setError("");
    setNotice("");
    setMarkingAll(true);
    try {
      const result = await requestJson<{ ok: boolean; updated?: number }>(
        "/api/notifications/read-all",
        { method: "PATCH" },
      );
      const now = new Date().toISOString();
      setNotifications((current) =>
        current.map((item) => (item.readAt ? item : { ...item, readAt: now })),
      );
      const count = typeof result.updated === "number" ? result.updated : unreadCount;
      setNotice(
        count === 1
          ? "1 notification marked as read."
          : `All ${count > 0 ? `${count} ` : ""}notifications marked as read.`,
      );
      notifyShellBadgeChanged();
      await load(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update notifications.");
    } finally {
      setMarkingAll(false);
    }
  }

  const unreadCount = notifications.filter((item) => !item.readAt).length;
  const visible =
    filter === "unread" ? notifications.filter((item) => !item.readAt) : notifications;

  return (
    <section className="user-management" aria-labelledby="notifications-title">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="notifications-title">Notifications</h1>
          <p>
            Personal account and workflow updates.{" "}
            {unreadCount > 0 ? `${unreadCount} unread.` : "You are all caught up."}
          </p>
        </div>
        <div className="notifications-header-actions">
          <button
            type="button"
            className={unreadCount > 0 ? "user-primary-button" : "user-secondary-button"}
            onClick={() => void markAllRead()}
            disabled={unreadCount === 0 || markingAll}
            style={{ whiteSpace: "nowrap", flexShrink: 0 }}
          >
            {markingAll ? (
              <>
                <Loader2 size={15} className="case-export-spin" aria-hidden="true" />
                Marking all as read…
              </>
            ) : (
              <>
                <CheckCheck size={16} aria-hidden="true" />
                {unreadCount > 0
                  ? `Mark all as read (${unreadCount})`
                  : "Mark all as read"}
              </>
            )}
          </button>
          <button
            type="button"
            className="user-icon-button"
            onClick={() => void load(notifications.length > 0)}
            disabled={loading || refreshing}
            aria-label="Refresh notifications"
          >
            <RefreshCw size={16} className={refreshing ? "case-export-spin" : undefined} />
          </button>
        </div>
      </div>

      <div className="notifications-toolbar">
        <div className="notifications-filter-group">
          <button
            type="button"
            className={filter === "all" ? "user-primary-button" : "user-secondary-button"}
            onClick={() => setFilter("all")}
            style={{ whiteSpace: "nowrap", flexShrink: 0 }}
          >
            All ({notifications.length})
          </button>
          <button
            type="button"
            className={filter === "unread" ? "user-primary-button" : "user-secondary-button"}
            onClick={() => setFilter("unread")}
            style={{ whiteSpace: "nowrap", flexShrink: 0 }}
          >
            Unread ({unreadCount})
          </button>
        </div>

        {unreadCount > 1 ? (
          <button
            type="button"
            className="user-secondary-button notifications-bulk-inline"
            onClick={() => void markAllRead()}
            disabled={markingAll}
            style={{ whiteSpace: "nowrap", flexShrink: 0 }}
          >
            <CheckCheck size={15} aria-hidden="true" />
            {markingAll ? "Marking…" : `Mark ${unreadCount} unread as read`}
          </button>
        ) : null}
      </div>

      {error ? (
        <p className="user-alert is-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="user-alert is-success" role="status">
          {notice}
        </p>
      ) : null}

      <section className="user-list-card notification-list" aria-label="Your notifications">
        {loading ? (
          <p className="user-table-message">Loading notifications…</p>
        ) : visible.length === 0 ? (
          <div className="module-placeholder">
            <Bell aria-hidden="true" size={34} />
            <h2>{filter === "unread" ? "No unread notifications" : "No notifications"}</h2>
            <p>New account and workflow updates will appear here.</p>
          </div>
        ) : (
          <>
            {visible.map((notification) => {
              const target = targetFor(notification);
              const isRead = Boolean(notification.readAt);
              const isBusy = busyId === notification.id;
              return (
                <article
                  className={`notification-item${isRead ? " is-read" : " is-unread"}`}
                  key={notification.id}
                >
                  <span className="notification-item-icon">
                    <Bell aria-hidden="true" size={17} />
                  </span>
                  <div className="notification-item-content">
                    <strong>{notification.title}</strong>
                    {notification.message ? <p>{notification.message}</p> : null}
                    <time dateTime={notification.createdAt}>
                      {new Date(notification.createdAt).toLocaleString()}
                    </time>
                    {target ? (
                      <p>
                        <Link
                          className="module-action-link"
                          href={target.href}
                          onClick={() => {
                            if (!isRead) void setRead(notification, true);
                          }}
                        >
                          {target.label}
                        </Link>
                      </p>
                    ) : null}
                  </div>
                  <div className="notification-item-actions">
                    <button
                      type="button"
                      className={`notification-read-btn${isRead ? " is-read-action" : " is-unread-action"}`}
                      disabled={isBusy || markingAll}
                      onClick={() => void setRead(notification, !isRead)}
                      aria-label={`${isRead ? "Mark as unread" : "Mark as read"}: ${notification.title}`}
                    >
                      {isBusy ? (
                        <>
                          <Loader2 size={14} className="case-export-spin" aria-hidden="true" />
                          Saving…
                        </>
                      ) : isRead ? (
                        <>
                          <RotateCcw size={13} aria-hidden="true" />
                          Mark as unread
                        </>
                      ) : (
                        <>
                          <Check size={14} aria-hidden="true" />
                          Mark as read
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}

            {visible.length >= 6 && unreadCount > 0 ? (
              <div className="notifications-footer-bar">
                <span>
                  {unreadCount} unread {unreadCount === 1 ? "notification" : "notifications"}
                </span>
                <button
                  type="button"
                  className="user-primary-button"
                  onClick={() => void markAllRead()}
                  disabled={markingAll}
                  style={{ minHeight: 36, whiteSpace: "nowrap", flexShrink: 0 }}
                >
                  <CheckCheck size={15} aria-hidden="true" />
                  {markingAll ? "Marking all as read…" : `Mark all ${unreadCount} as read`}
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>
    </section>
  );
}