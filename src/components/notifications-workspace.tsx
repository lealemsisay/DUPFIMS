"use client";

import { Bell, CheckCheck, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { RowActionMenu } from "./row-action-menu";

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

// Choose where a notification should lead, based on its wording.
function targetFor(notification: NotificationItem) {
  const text = `${notification.title} ${notification.message ?? ""}`.toLowerCase();
  if (text.includes("information")) {
    return { href: "/dashboard/information", label: "Open Information Flow" };
  }
  if (text.includes("case")) {
    return { href: "/dashboard/cases", label: "Open Cases" };
  }
  if (text.includes("student") || text.includes("peace forum member")) {
    return { href: "/dashboard/students", label: "Open Peace Forum Members" };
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await requestJson<{ notifications: NotificationItem[] }>(
        "/api/notifications",
      );
      setNotifications(result.notifications);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load notifications.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function setRead(notification: NotificationItem, read: boolean) {
    setError("");
    setNotice("");
    try {
      await requestJson(
        `/api/notifications/${encodeURIComponent(notification.id)}/read`,
        { method: "PATCH", body: JSON.stringify({ read }) },
      );
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update notification.");
    }
  }

  async function markAllRead() {
    setError("");
    setNotice("");
    try {
      await requestJson("/api/notifications/read-all", { method: "PATCH" });
      setNotice("All notifications marked as read.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update notifications.");
    }
  }

  const unreadNotifications = notifications.filter((item) => !item.readAt);
  const readNotifications = notifications.filter((item) => Boolean(item.readAt));

  function renderNotificationList(items: NotificationItem[], emptyTitle: string, emptyBody: string) {
    if (items.length === 0) {
      return (
        <div className="module-placeholder">
          <Bell aria-hidden="true" size={30} />
          <h2>{emptyTitle}</h2>
          <p>{emptyBody}</p>
        </div>
      );
    }
    return items.map((notification) => {
      const target = targetFor(notification);
      return (
        <article
          className={`notification-item${notification.readAt ? " is-read" : " is-unread"}`}
          key={notification.id}
        >
          <span className="notification-item-icon"><Bell aria-hidden="true" size={17} /></span>
          <div className="notification-item-content">
            <strong>{notification.title}</strong>
            {notification.message ? <p>{notification.message}</p> : null}
            <time dateTime={notification.createdAt}>{new Date(notification.createdAt).toLocaleString()}</time>
            {target ? (
              <p>
                <Link
                  className="module-action-link"
                  href={target.href}
                  onClick={() => {
                    if (!notification.readAt) void setRead(notification, true);
                  }}
                >
                  {target.label}
                </Link>
              </p>
            ) : null}
          </div>
          <RowActionMenu
            label={notification.title}
            actions={[
              {
                label: notification.readAt ? "Mark as unread" : "Mark as read",
                onSelect: () => void setRead(notification, !notification.readAt),
              },
            ]}
          />
        </article>
      );
    });
  }

  return (
    <section className="user-management" aria-labelledby="notifications-title">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="notifications-title">Notifications</h1>
          <p>
            Personal account and workflow updates.{" "}
            {unreadNotifications.length > 0
              ? `${unreadNotifications.length} unread.`
              : "You are all caught up."}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="user-secondary-button"
            onClick={() => void markAllRead()}
            disabled={unreadNotifications.length === 0}
          >
            <CheckCheck size={16} aria-hidden="true" /> Mark all as read
          </button>
          <button
            type="button"
            className="user-icon-button"
            onClick={() => void load()}
            aria-label="Refresh notifications"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
      {notice ? <p className="user-alert is-success" role="status">{notice}</p> : null}

      {loading ? (
        <p className="user-table-message">Loading notifications…</p>
      ) : (
        <div className="user-sections">
          <div>
            <div className="continuous-section-header">
              <h2>Unread Notifications</h2>
              <span>{unreadNotifications.length}</span>
            </div>
            <section className="notification-tray notification-list" aria-label="Unread notifications">
              {renderNotificationList(
                unreadNotifications,
                "No unread notifications",
                "You are caught up on all workflow alerts.",
              )}
            </section>
          </div>

          <div>
            <div className="continuous-section-header">
              <h2>Earlier Notifications</h2>
              <span>{readNotifications.length}</span>
            </div>
            <section className="notification-tray notification-list" aria-label="Earlier notifications">
              {renderNotificationList(
                readNotifications,
                "No earlier notifications",
                "Read notifications will remain listed here for reference.",
              )}
            </section>
          </div>
        </div>
      )}
    </section>
  );
}