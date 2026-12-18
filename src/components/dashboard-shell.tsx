"use client";

import {
  Bell,
  Building2,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardList,
  Gauge,
  LogOut,
  Mail,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useRef } from "react";
import type { ReactNode } from "react";
import { canAccessDashboardRoute } from "@/lib/module-access";
import { EXECUTIVE_MEMBER_ROLES } from "@/lib/executive-roles";
import { ProfilePhotoImage } from "./profile-photo-image";
import { GlobalCallAlert } from "./global-call-alert";

type MessageNotificationItem = {
  id: string;
  displayName: string;
  senderName: string;
  preview: string;
  time: string;
  unreadCount: number;
};

type ConversationSummary = {
  id: string;
  displayName: string;
  unreadCount: number;
  updatedAt: string;
  lastMessage: {
    body: string;
    createdAt: string;
    sender: { fullName: string };
  } | null;
};

const navigation = [
  { label: "Dashboard", href: "/dashboard", icon: Gauge, group: 0 },
  { label: "Peace Forum Members", href: "/dashboard/students", icon: UsersRound, group: 0 },
  {
    label: "Disciplinary Cases",
    href: "/dashboard/cases",
    icon: ShieldAlert,
    group: 0,
  },
  {
    label: "Forwarded Cases",
    href: "/dashboard/forwarded-cases",
    icon: ClipboardList,
    group: 0,
  },
  {
    label: "Information Flow",
    href: "/dashboard/information",
    icon: ClipboardList,
    group: 0,
  },
  {
    label: "Forwarded Information",
    href: "/dashboard/forwarded-information",
    icon: ClipboardList,
    group: 0,
  },
  { label: "Notifications", href: "/dashboard/notifications", icon: Bell, group: 1 },
  { label: "Messages", href: "/dashboard/messages", icon: Mail, group: 1 },
  {
    label: "Reports and Analytics",
    href: "/dashboard/reports",
    icon: ChartNoAxesCombined,
    group: 1,
  },
  { label: "User Management", href: "/dashboard/users", icon: UserRound, group: 2 },
  { label: "Campus Management", href: "/dashboard/campuses", icon: Building2, group: 2 },
  { label: "Account Requests", href: "/dashboard/account-requests", icon: UserRound, group: 2 },
  { label: "Account Approvals", href: "/dashboard/account-approvals", icon: ShieldCheck, group: 2 },
  { label: "University Settings", href: "/dashboard/settings", icon: Settings, group: 2 },
  { label: "Audit Logs", href: "/dashboard/audit-logs", icon: ShieldCheck, group: 2 },
  { label: "My Profile", href: "/dashboard/profile", icon: UserRound, group: 3 },
  {
    label: "PF Executive Members",
    href: "/dashboard/executive-members",
    icon: UsersRound,
    roles: [...EXECUTIVE_MEMBER_ROLES],
    group: 3,
  },
];

function routeFromHref(href: string) {
  return href === "/dashboard" ? "dashboard" : href.replace(/^\/dashboard\//, "");
}

function formatMessageTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

type DashboardShellProps = {
  children: ReactNode;
  userName: string;
  userEmail: string;
  permissions: string[];
  roles?: string[];
  userId?: string;
  hasPhoto?: boolean;
  photoUpdatedAt?: string | null;
};

export function DashboardShell({
  children,
  userName,
  userEmail,
  permissions,
  roles = [],
  userId = "",
  hasPhoto = false,
  photoUpdatedAt = null,
}: DashboardShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [compactViewport, setCompactViewport] = useState(false);
  const [signOutError, setSignOutError] = useState<string>();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState<number | string>(0);
  const [messagePanelOpen, setMessagePanelOpen] = useState(false);
  const [unreadMessageCount, setUnreadMessageCount] = useState<number>(0);
  const [messageNotifications, setMessageNotifications] = useState<MessageNotificationItem[]>([]);
  const pathname = usePathname();
  const router = useRouter();
  const sidebarRef = useRef<HTMLElement | null>(null);
  const profileMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const mobileProfileMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const messagePanelRef = useRef<HTMLDivElement | null>(null);
  const messageTriggerRef = useRef<HTMLButtonElement | null>(null);
  const isMessaging = pathname === "/dashboard/messages";
  const canReadMessages = permissions.includes("messages:read");

  useEffect(() => {
    const media = window.matchMedia("(max-width: 820px)");
    const syncViewport = () => setCompactViewport(media.matches);
    syncViewport();
    media.addEventListener("change", syncViewport);
    return () => media.removeEventListener("change", syncViewport);
  }, []);

  useEffect(() => {
    const element = sidebarRef.current;
    if (!element) return;
    const restoreScroll = () => {
      const saved = Number.parseInt(
        localStorage.getItem("dashboard-sidebar-scroll-position") ?? "0",
        10,
      );
      element.scrollTop = Number.isFinite(saved) ? saved : 0;
    };
    const saveScroll = () => {
      localStorage.setItem(
        "dashboard-sidebar-scroll-position",
        String(element.scrollTop),
      );
    };
    restoreScroll();
    element.addEventListener("scroll", saveScroll, { passive: true });
    return () => element.removeEventListener("scroll", saveScroll);
  }, []);

  useEffect(() => {
    const element = sidebarRef.current;
    if (!element) return;
    const frame = requestAnimationFrame(() => {
      const saved = Number.parseInt(
        localStorage.getItem("dashboard-sidebar-scroll-position") ?? "0",
        10,
      );
      element.scrollTop = Number.isFinite(saved) ? saved : 0;
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname]);

  function toggleNavigation() {
    if (compactViewport) {
      setMobileMenuOpen((open) => !open);
      return;
    }
    setSidebarCollapsed((collapsed) => !collapsed);
  }

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfileMenuOpen(false);
    };
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        (profileMenuContainerRef.current &&
          profileMenuContainerRef.current.contains(target)) ||
        (mobileProfileMenuContainerRef.current &&
          mobileProfileMenuContainerRef.current.contains(target))
      ) {
        return;
      }
      setProfileMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handlePointerDown);
    };
  }, [profileMenuOpen]);

  useEffect(() => {
    if (!messagePanelOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMessagePanelOpen(false);
    };
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        (messagePanelRef.current && messagePanelRef.current.contains(target)) ||
        (messageTriggerRef.current && messageTriggerRef.current.contains(target))
      ) {
        return;
      }
      setMessagePanelOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handlePointerDown);
    };
  }, [messagePanelOpen]);

  useEffect(() => {
    async function loadUnreadCount() {
      try {
        const result = await fetch("/api/notifications", {
          cache: "no-store",
        });
        if (result.ok) {
          const data = await result.json();
          const unread = (data.notifications ?? []).filter(
            (n: { readAt: string | null }) => !n.readAt,
          ).length;
          setUnreadNotificationCount(unread > 9 ? "9+" : unread);
        }
      } catch {
        setUnreadNotificationCount(0);
      }
    }
    void loadUnreadCount();
    const onNotificationsUpdated = () => {
      void loadUnreadCount();
    };
    window.addEventListener("dupfims:notifications-updated", onNotificationsUpdated);
    return () => {
      window.removeEventListener("dupfims:notifications-updated", onNotificationsUpdated);
    };
  }, [pathname]);

  const loadMessageSummary = useCallback(async () => {
    if (!canReadMessages) return;
    try {
      const response = await fetch("/api/messaging/conversations", {
        cache: "no-store",
        credentials: "include",
      });
      if (!response.ok) return;
      const data = (await response.json()) as {
        conversations?: ConversationSummary[];
        unreadTotal?: number;
      };
      const conversations = data.conversations ?? [];
      setUnreadMessageCount(data.unreadTotal ?? 0);
      const items: MessageNotificationItem[] = conversations
        .filter((conv) => conv.lastMessage !== null)
        .sort((a, b) => {
          if (a.unreadCount > 0 && b.unreadCount === 0) return -1;
          if (b.unreadCount > 0 && a.unreadCount === 0) return 1;
          const timeA = new Date(a.lastMessage?.createdAt ?? a.updatedAt).getTime();
          const timeB = new Date(b.lastMessage?.createdAt ?? b.updatedAt).getTime();
          return timeB - timeA;
        })
        .slice(0, 10)
        .map((conv) => ({
          id: conv.id,
          displayName: conv.displayName,
          senderName: conv.lastMessage?.sender.fullName ?? conv.displayName,
          preview: conv.lastMessage?.body ?? "",
          time: formatMessageTime(conv.lastMessage?.createdAt ?? conv.updatedAt),
          unreadCount: conv.unreadCount,
        }));
      setMessageNotifications(items);
    } catch {
      // Keep last known message summary on transient errors
    }
  }, [canReadMessages]);

  useEffect(() => {
    if (!canReadMessages) return;
    const initial = window.setTimeout(() => void loadMessageSummary(), 0);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void loadMessageSummary();
    }, 10000);
    const onMessagesUpdated = () => {
      void loadMessageSummary();
    };
    window.addEventListener("dupfims:messages-updated", onMessagesUpdated);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
      window.removeEventListener("dupfims:messages-updated", onMessagesUpdated);
    };
  }, [canReadMessages, loadMessageSummary]);

  function openConversationFromNotification(conversationId: string) {
    setMessagePanelOpen(false);
    setMobileMenuOpen(false);
    const targetUrl = `/dashboard/messages?conversation=${encodeURIComponent(conversationId)}`;
    if (pathname === "/dashboard/messages") {
      window.history.replaceState(null, "", targetUrl);
      window.dispatchEvent(
        new CustomEvent("dupfims:open-conversation", { detail: { conversationId } }),
      );
      return;
    }
    router.push(targetUrl);
  }

  async function handleSignOut() {
    setSignOutError(undefined);
    setIsSigningOut(true);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) {
        setSignOutError("Unable to sign out. Please try again.");
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setSignOutError("Unable to sign out. Please try again.");
    } finally {
      setIsSigningOut(false);
    }
  }

  const visibleNavigation = navigation.filter((route) =>
    route.roles
      ? route.roles.some((role) => roles.includes(role))
      : canAccessDashboardRoute(routeFromHref(route.href), permissions),
  );

  const profileMenu = profileMenuOpen ? (
    <div className="profile-menu" role="menu">
      <span className="profile-menu-name">{userName}</span>
      <span className="profile-menu-email">{userEmail}</span>
      <Link
        className="profile-menu-item"
        href="/dashboard/profile"
        role="menuitem"
        onClick={() => {
          setProfileMenuOpen(false);
          setMobileMenuOpen(false);
        }}
      >
        <UserRound aria-hidden="true" size={15} />
        My Profile
      </Link>
      <button
        className="profile-menu-item profile-menu-signout"
        type="button"
        role="menuitem"
        onClick={() => {
          setProfileMenuOpen(false);
          void handleSignOut();
        }}
        disabled={isSigningOut}
      >
        <LogOut aria-hidden="true" size={15} />
        {isSigningOut ? "Signing out..." : "Sign out"}
      </button>
    </div>
  ) : null;

  return (
    <div className={`dashboard-root${isMessaging ? " is-messaging" : ""}`}>
      <header className="dashboard-header">
        <button
          className="sidebar-menu-button"
          type="button"
          onClick={toggleNavigation}
          aria-label={
            compactViewport
              ? mobileMenuOpen
                ? "Close navigation"
                : "Open navigation"
              : sidebarCollapsed
                ? "Expand navigation"
                : "Collapse navigation"
          }
          aria-expanded={compactViewport ? mobileMenuOpen : !sidebarCollapsed}
          aria-controls="dashboard-navigation"
        >
          {mobileMenuOpen ? (
            <X aria-hidden="true" size={18} />
          ) : (
            <Menu aria-hidden="true" size={18} />
          )}
        </button>
        <Link className="dashboard-brand" href="/dashboard">
          <span className="brand-crest" aria-hidden="true">
            <Image
              src="/images/dilla-university-logo.jpg"
              alt=""
              width={36}
              height={46}
              style={{ width: "auto" }}
            />
          </span>
          <span className="dashboard-brand-text">
            <span className="dashboard-brand-title">DILLA UNIVERSITY</span>
            <span className="dashboard-brand-subtitle">
              Peace Forum Information Management System
            </span>
          </span>
        </Link>
        <div className="dashboard-user">
          {permissions.includes("notifications:read") ? (
            <Link
              className="notification-link"
              href="/dashboard/notifications"
              aria-label="View notifications"
            >
              <Bell aria-hidden="true" size={18} />
              <span className="notification-badge">
                {unreadNotificationCount}
              </span>
            </Link>
          ) : null}
          <div className="profile-menu-wrap" ref={mobileProfileMenuContainerRef}>
            <button
              className="user-avatar"
              type="button"
              onClick={() => setProfileMenuOpen((open) => !open)}
              aria-label="Open my profile menu"
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
            >
              <ProfilePhotoImage
                userId={userId}
                hasPhoto={hasPhoto}
                name={userName}
                version={photoUpdatedAt}
                size={32}
                previewable={false}
                fallback={<UserRound aria-hidden="true" size={19} />}
              />
            </button>
            {compactViewport ? profileMenu : null}
          </div>
          <span className="user-details">
            <strong>{userName}</strong>
            <span>{userEmail}</span>
          </span>
        </div>
      </header>
      {signOutError ? (
        <p className="dashboard-signout-error" role="alert">
          {signOutError}
        </p>
      ) : null}
      {mobileMenuOpen ? (
        <button
          className="sidebar-backdrop"
          type="button"
          aria-label="Close navigation"
          onClick={() => setMobileMenuOpen(false)}
        />
      ) : null}
      <div
        className={`dashboard-frame${sidebarCollapsed ? " is-collapsed" : ""}`}
      >
        <aside
          ref={sidebarRef}
          className={`dashboard-sidebar${mobileMenuOpen ? " is-open" : ""}${sidebarCollapsed ? " collapsed" : ""}`}
          id="dashboard-navigation"
        >
          <div className="sidebar-brand">
            <Link
              className="sidebar-brand-link"
              href="/dashboard"
              onClick={() => setMobileMenuOpen(false)}
            >
              <span className="brand-crest sidebar-brand-crest" aria-hidden="true">
                <Image
                  src="/images/dilla-university-logo.jpg"
                  alt=""
                  width={36}
                  height={36}
                />
              </span>
              {sidebarCollapsed ? null : (
                <span className="sidebar-brand-copy">
                  <span className="sidebar-brand-title">DILLA UNIVERSITY</span>
                  <small className="sidebar-label">Peace Forum</small>
                </span>
              )}
            </Link>
            <button
              className="sidebar-menu-button sidebar-collapse-button"
              type="button"
              onClick={toggleNavigation}
              aria-label={
                sidebarCollapsed ? "Expand navigation" : "Collapse navigation"
              }
              aria-expanded={!sidebarCollapsed}
              aria-controls="dashboard-navigation"
              title={sidebarCollapsed ? "Expand menu" : "Collapse menu"}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen aria-hidden="true" size={17} />
              ) : (
                <PanelLeftClose aria-hidden="true" size={17} />
              )}
            </button>
          </div>
          <nav className="dashboard-nav" aria-label="Main navigation">
            {visibleNavigation.map(({ label, href, icon: Icon, group }, index) => {
              const isActive =
                pathname === href ||
                (href !== "/dashboard" && pathname.startsWith(`${href}/`));
              const displayLabel =
                href === "/dashboard/audit-logs" && !permissions.includes("audit:read")
                  ? "My Audit History"
                  : label;
              const showDivider =
                index > 0 && visibleNavigation[index - 1].group !== group;

              const nestedItems: Array<{ label: string; href: string }> =
                href === "/dashboard/users" && permissions.includes("users:manage")
                  ? roles.includes("Peace Forum President")
                    ? [
                        { label: "Authorized Accounts", href: "/dashboard/users" },
                        { label: "Approved Accounts", href: "/dashboard/users/approved-accounts" },
                        { label: "Pending Requests", href: "/dashboard/users/pending-requests" },
                        { label: "Rejected Requests", href: "/dashboard/users/rejected-requests" },
                      ]
                    : roles.includes("System Administrator")
                      ? [
                          { label: "Authorized Accounts", href: "/dashboard/users" },
                          { label: "VP Positions", href: "/dashboard/users/positions" },
                        ]
                      : []
                  : href === "/dashboard/account-requests" && permissions.includes("users:read")
                    ? [
                        { label: "My Requests", href: "/dashboard/account-requests" },
                        { label: "Approved Directory", href: "/dashboard/account-requests/approved-directory" },
                      ]
                    : href === "/dashboard/account-approvals"
                      ? [
                          { label: "Pending Requests", href: "/dashboard/account-approvals" },
                          { label: "Approval History", href: "/dashboard/account-approvals/history" },
                        ]
                      : href === "/dashboard/students"
                        ? [
                            { label: "Approved Members", href: "/dashboard/students" },
                            { label: "Student & Housing Records", href: "/dashboard/students/records" },
                          ]
                        : [];

              if (href === "/dashboard/messages") {
                return (
                  <div className="dashboard-nav-entry sidebar-messages-entry" key={label}>
                    {showDivider ? (
                      <span className="sidebar-nav-divider" aria-hidden="true" />
                    ) : null}
                    <div className={`dashboard-nav-link sidebar-messages-row${isActive ? " is-active" : ""}`}>
                      <button
                        ref={messageTriggerRef}
                        type="button"
                        className="sidebar-message-icon-button"
                        aria-label={`Message notifications${unreadMessageCount > 0 ? ` (${unreadMessageCount} unread)` : ""}`}
                        aria-expanded={messagePanelOpen}
                        aria-haspopup="dialog"
                        title="Open message notifications"
                        onClick={() => {
                          setMessagePanelOpen((open) => !open);
                          void loadMessageSummary();
                        }}
                      >
                        <Icon
                          className="dashboard-nav-icon"
                          aria-hidden="true"
                          size={17}
                        />
                        {unreadMessageCount > 0 ? (
                          <span className="sidebar-message-badge" aria-label={`${unreadMessageCount} unread messages`}>
                            {unreadMessageCount > 99 ? "99+" : unreadMessageCount}
                          </span>
                        ) : null}
                      </button>
                      {sidebarCollapsed ? null : (
                        <Link
                          className="sidebar-messages-label-link"
                          href={href}
                          scroll={false}
                          aria-current={isActive ? "page" : undefined}
                          onClick={() => {
                            setMobileMenuOpen(false);
                            setMessagePanelOpen(false);
                          }}
                        >
                          <span>{displayLabel}</span>
                          {unreadMessageCount > 0 ? (
                            <span className="sidebar-message-count-pill">
                              {unreadMessageCount > 99 ? "99+" : unreadMessageCount}
                            </span>
                          ) : null}
                        </Link>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <div className="dashboard-nav-entry" key={label}>
                  {showDivider ? (
                    <span className="sidebar-nav-divider" aria-hidden="true" />
                  ) : null}
                  <Link
                    className={`dashboard-nav-link${isActive ? " is-active" : ""}`}
                    href={href}
                    scroll={false}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setMobileMenuOpen(false)}
                    title={sidebarCollapsed ? displayLabel : undefined}
                  >
                    <Icon
                      className="dashboard-nav-icon"
                      aria-hidden="true"
                      size={17}
                    />
                    {sidebarCollapsed ? null : <span>{displayLabel}</span>}
                  </Link>
                  {!sidebarCollapsed && isActive && nestedItems.length > 0 ? (
                    <div className="sidebar-subnav" aria-label={`${displayLabel} nested pages`}>
                      {nestedItems.map((sub) => {
                        const subActive = pathname === sub.href;
                        return (
                          <Link
                            key={sub.href}
                            href={sub.href}
                            scroll={false}
                            className={`sidebar-subnav-link${subActive ? " is-active" : ""}`}
                            aria-current={subActive ? "page" : undefined}
                            onClick={() => setMobileMenuOpen(false)}
                          >
                            <span>{sub.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </nav>
          <div className="sidebar-footer">
            {permissions.includes("notifications:read") ? (
              <Link
                className="sidebar-notification-link"
                href="/dashboard/notifications"
                aria-label="View notifications"
                onClick={() => setMobileMenuOpen(false)}
                title={sidebarCollapsed ? "Notifications" : undefined}
              >
                <span className="notification-link">
                  <Bell aria-hidden="true" size={17} />
                  <span className="notification-badge">
                    {unreadNotificationCount}
                  </span>
                </span>
                {sidebarCollapsed ? null : (
                  <span className="sidebar-notification-label">
                    Notifications
                  </span>
                )}
              </Link>
            ) : null}
            <div className="profile-menu-wrap sidebar-profile-wrap" ref={profileMenuContainerRef}>
              <button
                className="sidebar-user-trigger"
                type="button"
                onClick={() => setProfileMenuOpen((open) => !open)}
                aria-label="Open my profile menu"
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                title={sidebarCollapsed ? userName : undefined}
              >
                <span className="user-avatar">
                  <ProfilePhotoImage
                    userId={userId}
                    hasPhoto={hasPhoto}
                    name={userName}
                    version={photoUpdatedAt}
                    size={36}
                    previewable={false}
                    fallback={<UserRound aria-hidden="true" size={19} />}
                  />
                </span>
                {sidebarCollapsed ? null : (
                  <>
                    <span className="user-details">
                      <strong>{userName}</strong>
                      <span>{userEmail}</span>
                    </span>
                    <ChevronRight
                      className="sidebar-user-chevron"
                      aria-hidden="true"
                      size={15}
                    />
                  </>
                )}
              </button>
              {!compactViewport ? profileMenu : null}
            </div>
          </div>
        </aside>
        {messagePanelOpen ? (
          <div
            ref={messagePanelRef}
            className="message-notifications-panel"
            role="dialog"
            aria-label="Message notifications"
          >
            <div className="message-notifications-header">
              <div>
                <strong>Message Notifications</strong>
                <span>
                  {unreadMessageCount > 0
                    ? `${unreadMessageCount} unread message${unreadMessageCount === 1 ? "" : "s"}`
                    : "All caught up"}
                </span>
              </div>
              <button
                type="button"
                className="user-icon-button"
                aria-label="Close message notifications"
                onClick={() => setMessagePanelOpen(false)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <div className="message-notifications-list">
              {messageNotifications.length === 0 ? (
                <p className="message-notifications-empty">
                  No recent messages yet.
                </p>
              ) : (
                messageNotifications.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`message-notification-item${item.unreadCount > 0 ? " is-unread" : ""}`}
                    onClick={() => openConversationFromNotification(item.id)}
                  >
                    <div className="message-notification-top">
                      <strong>{item.senderName}</strong>
                      <span className="message-notification-time">{item.time}</span>
                    </div>
                    {item.displayName !== item.senderName ? (
                      <span className="message-notification-context">
                        in {item.displayName}
                      </span>
                    ) : null}
                    <p className="message-notification-preview">{item.preview}</p>
                    {item.unreadCount > 0 ? (
                      <span className="message-notification-unread-dot">
                        {item.unreadCount} unread
                      </span>
                    ) : null}
                  </button>
                ))
              )}
            </div>
            <div className="message-notifications-footer">
              <Link
                href="/dashboard/messages"
                className="message-notifications-view-all"
                onClick={() => {
                  setMessagePanelOpen(false);
                  setMobileMenuOpen(false);
                }}
              >
                Open Messages workspace
              </Link>
            </div>
          </div>
        ) : null}
        <main
          className={`dashboard-main${isMessaging ? " is-messaging" : ""}`}
        >
          {children}
        </main>
      </div>
      <GlobalCallAlert
        currentUserId={userId}
        enabled={canReadMessages && !isMessaging}
      />
    </div>
  );
}
