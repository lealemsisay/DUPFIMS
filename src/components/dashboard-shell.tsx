"use client";

import {
  Bell,
  Building2,
  ChartNoAxesCombined,
  ChevronDown,
  ClipboardList,
  Expand,
  Gauge,
  LogOut,
  Mail,
  Menu,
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
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { canAccessDashboardRoute } from "@/lib/module-access";
import { EXECUTIVE_MEMBER_ROLES } from "@/lib/executive-roles";
import {
  ProfileImagePreviewProvider,
  useProfileImagePreview,
} from "./profile-image-preview";

type NavItem = {
  label: string;
  href: string;
  icon: typeof Gauge;
  group: number;
  roles?: readonly string[];
};

const navigation: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: Gauge, group: 1 },
  { label: "Peace Forum Members", href: "/dashboard/students", icon: UsersRound, group: 1 },
  {
    label: "Disciplinary Cases",
    href: "/dashboard/cases",
    icon: ShieldAlert,
    group: 1,
  },
  {
    label: "Forwarded Cases",
    href: "/dashboard/forwarded-cases",
    icon: ClipboardList,
    group: 1,
  },
  {
    label: "Information Flow",
    href: "/dashboard/information",
    icon: ClipboardList,
    group: 1,
  },
  { label: "Notifications", href: "/dashboard/notifications", icon: Bell, group: 2 },
  { label: "Messages", href: "/dashboard/messages", icon: Mail, group: 2 },
  {
    label: "Reports and Analytics",
    href: "/dashboard/reports",
    icon: ChartNoAxesCombined,
    group: 2,
  },
  { label: "User Management", href: "/dashboard/users", icon: UserRound, group: 3 },
  { label: "Campus Management", href: "/dashboard/campuses", icon: Building2, group: 3 },
  // Account Requests: available to authorized creators (users:request).
  // Account Approvals: split between President's Office Chairman and University President.
  { label: "Account Requests", href: "/dashboard/account-requests", icon: UserRound, group: 3 },
  { label: "Account Approvals", href: "/dashboard/account-approvals", icon: ShieldCheck, group: 3 },
  { label: "University Settings", href: "/dashboard/settings", icon: Settings, group: 3 },
  { label: "Audit Logs", href: "/dashboard/audit-logs", icon: ShieldCheck, group: 3 },
  { label: "My Profile", href: "/dashboard/profile", icon: UserRound, group: 3 },
  {
    label: "PF Executive Members",
    href: "/dashboard/executive-members",
    icon: UsersRound,
    group: 3,
    roles: [...EXECUTIVE_MEMBER_ROLES],
  },
];

function routeFromHref(href: string) {
  return href === "/dashboard" ? "dashboard" : href.replace(/^\/dashboard\//, "");
}

type UnreadMessageItem = {
  id: string;
  conversationId: string;
  conversationName: string;
  senderName: string;
  preview: string;
  createdAt: string;
  unreadCount: number;
};

type DashboardShellProps = {
  children: ReactNode;
  userName: string;
  userEmail: string;
  permissions: string[];
  photoUrl?: string | null;
  roles?: string[];
  userId?: string;
  hasPhoto?: boolean;
  photoUpdatedAt?: string | null;
};

function formatMessageTime(iso: string) {
  const date = new Date(iso);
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

function DashboardShellContent({
  children,
  userName,
  userEmail,
  permissions,
  photoUrl = null,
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
  const [unreadMessageCount, setUnreadMessageCount] = useState(0);
  const [unreadMessageItems, setUnreadMessageItems] = useState<UnreadMessageItem[]>([]);
  const [messagePanelOpen, setMessagePanelOpen] = useState(false);
  const [failedPhotoUrl, setFailedPhotoUrl] = useState<string | null>(null);
  const pathname = usePathname();
  const router = useRouter();
  const sidebarRef = useRef<HTMLElement | null>(null);
  const derivedPhotoUrl =
    photoUrl ??
    (hasPhoto && userId
      ? `/api/profile/photo/${encodeURIComponent(userId)}${photoUpdatedAt ? `?v=${encodeURIComponent(photoUpdatedAt)}` : ""}`
      : null);
  const activePhotoUrl = derivedPhotoUrl && derivedPhotoUrl !== failedPhotoUrl ? derivedPhotoUrl : null;
  const { openPreview } = useProfileImagePreview();
  const isMessaging = pathname === "/dashboard/messages";

  const canReadNotifications = permissions.includes("notifications:read");
  const canReadMessages = permissions.includes("messages:read");

  const visibleNavigation = navigation.filter((route) =>
    route.roles
      ? route.roles.some((role) => roles.includes(role))
      : canAccessDashboardRoute(routeFromHref(route.href), permissions),
  );
  const activeItem =
    visibleNavigation.find(
      ({ href }) =>
        pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`)),
    ) ?? visibleNavigation[0];
  const currentTitle =
    activeItem?.href === "/dashboard/audit-logs" && !permissions.includes("audit:read")
      ? "My Audit History"
      : (activeItem?.label ?? "Dashboard");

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

  const loadUnreadCounters = useCallback(async () => {
    if (canReadNotifications) {
      try {
        const result = await fetch("/api/notifications", {
          cache: "no-store",
        });
        if (result.ok) {
          const data = await result.json();
          const unread = Array.isArray(data.notifications)
            ? data.notifications.filter((n: { readAt: string | null }) => !n.readAt).length
            : 0;
          setUnreadNotificationCount(unread > 9 ? "9+" : unread);
        }
      } catch {
        setUnreadNotificationCount(0);
      }
    }

    if (canReadMessages) {
      try {
        const result = await fetch("/api/messaging/unread-summary", {
          cache: "no-store",
        });
        if (result.ok) {
          const data = (await result.json()) as {
            unreadTotal?: number;
            items?: UnreadMessageItem[];
          };
          setUnreadMessageCount(data.unreadTotal ?? 0);
          setUnreadMessageItems(Array.isArray(data.items) ? data.items : []);
        }
      } catch {
        setUnreadMessageCount(0);
      }
    }
  }, [canReadNotifications, canReadMessages]);

  useEffect(() => {
    const initial = window.setTimeout(() => void loadUnreadCounters(), 0);
    const interval = window.setInterval(() => void loadUnreadCounters(), 20000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [loadUnreadCounters, pathname]);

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

  function openSelfPreview() {
    if (!activePhotoUrl) return;
    openPreview({
      src: activePhotoUrl,
      alt: `${userName} profile photo`,
      title: userName,
      subtitle: userEmail,
    });
  }

  function openMessageNotification(conversationId: string) {
    setMessagePanelOpen(false);
    setMobileMenuOpen(false);
    router.push(`/dashboard/messages?conversationId=${encodeURIComponent(conversationId)}`);
  }

  return (
    <div className={`dashboard-root${isMessaging ? " is-messaging" : ""}`}>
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
          className={`dashboard-sidebar${mobileMenuOpen ? " is-open" : ""}${sidebarCollapsed ? " collapsed" : ""}`}
          id="dashboard-navigation"
        >
          <div className="sidebar-brand-bar">
            <Link
              className="sidebar-brand"
              href="/dashboard"
              onClick={() => setMobileMenuOpen(false)}
            >
              <span className="brand-crest sidebar-brand-crest" aria-hidden="true">
                <Image
                  src="/images/dilla-university-logo.jpg"
                  alt=""
                  width={34}
                  height={34}
                />
              </span>
              {sidebarCollapsed ? null : (
                <span className="sidebar-brand-copy">
                  <span className="sidebar-brand-title">DILLA UNIVERSITY</span>
                  <small className="sidebar-label">DUPFIMS</small>
                </span>
              )}
            </Link>
            <button
              className="sidebar-collapse-button"
              type="button"
              onClick={toggleNavigation}
              aria-label={
                compactViewport
                  ? "Close navigation"
                  : sidebarCollapsed
                    ? "Expand navigation"
                    : "Collapse navigation"
              }
              aria-expanded={compactViewport ? mobileMenuOpen : !sidebarCollapsed}
              aria-controls="dashboard-navigation"
            >
              {sidebarCollapsed && !compactViewport ? (
                <Menu aria-hidden="true" size={17} />
              ) : (
                <X aria-hidden="true" size={17} />
              )}
            </button>
          </div>

          <nav
            ref={sidebarRef}
            className="dashboard-nav"
            aria-label="Main navigation"
          >
            {visibleNavigation.map(({ label, href, icon: Icon, group }, index) => {
              const previousGroup = index > 0 ? visibleNavigation[index - 1]?.group : group;
              const showDivider = index > 0 && group !== previousGroup;
              const isActive =
                pathname === href ||
                (href !== "/dashboard" && pathname.startsWith(`${href}/`));
              const displayLabel =
                href === "/dashboard/audit-logs" && !permissions.includes("audit:read")
                  ? "My Audit History"
                  : label;

              if (href === "/dashboard/messages") {
                return (
                  <div className="dashboard-nav-entry" key={label}>
                    {showDivider ? (
                      <span className="sidebar-nav-divider" aria-hidden="true" />
                    ) : null}
                    <div className="dashboard-nav-link-row">
                      {!sidebarCollapsed ? (
                        <>
                          <button
                            type="button"
                            className="sidebar-message-panel-trigger"
                            aria-label="Open message notifications"
                            aria-expanded={messagePanelOpen}
                            title="Message notifications"
                            onClick={() => {
                              setMessagePanelOpen((open) => !open);
                              void loadUnreadCounters();
                            }}
                          >
                            <Mail aria-hidden="true" size={16} />
                          </button>
                          <Link
                            className={`dashboard-nav-link${isActive ? " is-active" : ""}`}
                            href={href}
                            scroll={false}
                            aria-current={isActive ? "page" : undefined}
                            onClick={() => setMobileMenuOpen(false)}
                          >
                            <span>{displayLabel}</span>
                            {unreadMessageCount > 0 ? (
                              <span
                                className="sidebar-message-badge"
                                aria-label={`${unreadMessageCount} unread messages`}
                              >
                                {unreadMessageCount > 99 ? "99+" : unreadMessageCount}
                              </span>
                            ) : null}
                          </Link>
                        </>
                      ) : (
                        <button
                          type="button"
                          className={`dashboard-nav-link${isActive ? " is-active" : ""}`}
                          aria-label={`${displayLabel}${unreadMessageCount > 0 ? ` (${unreadMessageCount} unread)` : ""}`}
                          aria-expanded={messagePanelOpen}
                          title={`${displayLabel}${unreadMessageCount > 0 ? ` (${unreadMessageCount} unread)` : ""}`}
                          onClick={() => {
                            setSidebarCollapsed(false);
                            setMessagePanelOpen(true);
                            void loadUnreadCounters();
                          }}
                        >
                          <Mail className="dashboard-nav-icon" aria-hidden="true" size={17} />
                        </button>
                      )}
                    </div>

                    {messagePanelOpen && !sidebarCollapsed ? (
                      <div
                        className="sidebar-message-panel"
                        role="region"
                        aria-label="Unread message notifications"
                      >
                        <div className="sidebar-message-panel-header">
                          <strong>
                            Message Notifications ({unreadMessageCount})
                          </strong>
                          <button
                            type="button"
                            className="sidebar-message-panel-close"
                            onClick={() => setMessagePanelOpen(false)}
                            aria-label="Close message notification panel"
                          >
                            <X size={14} />
                          </button>
                        </div>
                        {unreadMessageItems.length === 0 ? (
                          <p className="sidebar-message-empty">No unread messages.</p>
                        ) : (
                          <div className="sidebar-message-list">
                            {unreadMessageItems.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                className="sidebar-message-item"
                                onClick={() => openMessageNotification(item.conversationId)}
                              >
                                <div className="sidebar-message-item-top">
                                  <strong>{item.senderName}</strong>
                                  <time dateTime={item.createdAt}>
                                    {formatMessageTime(item.createdAt)}
                                  </time>
                                </div>
                                <span className="sidebar-message-item-preview">
                                  {item.preview}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                        <Link
                          className="sidebar-message-panel-footer"
                          href="/dashboard/messages"
                          onClick={() => {
                            setMessagePanelOpen(false);
                            setMobileMenuOpen(false);
                          }}
                        >
                          Open Messages
                        </Link>
                      </div>
                    ) : null}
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
                </div>
              );
            })}
          </nav>

          <div className="sidebar-footer">
            <div className="sidebar-footer-row">
              {activePhotoUrl ? (
                <button
                  type="button"
                  className="sidebar-footer-avatar sidebar-footer-avatar-btn"
                  onClick={openSelfPreview}
                  aria-label={`View larger profile photo for ${userName}`}
                  title="Click to enlarge profile photo"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- authenticated actor profile photo stream */}
                  <img
                    src={activePhotoUrl}
                    alt={`${userName} profile photo`}
                    onError={() => setFailedPhotoUrl(activePhotoUrl)}
                  />
                </button>
              ) : (
                <span className="sidebar-footer-avatar" aria-hidden="true">
                  <UserRound size={16} />
                </span>
              )}
              {sidebarCollapsed ? null : (
                <Link
                  className="sidebar-footer-user"
                  href="/dashboard/profile"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <span className="sidebar-footer-meta">
                    <strong>{userName}</strong>
                    <span>{userEmail}</span>
                  </span>
                </Link>
              )}
              {sidebarCollapsed ? null : (
                <button
                  type="button"
                  className="sidebar-footer-signout"
                  onClick={() => void handleSignOut()}
                  disabled={isSigningOut}
                  aria-label="Sign out"
                  title="Sign out"
                >
                  <LogOut aria-hidden="true" size={15} />
                </button>
              )}
            </div>
          </div>
        </aside>

        <div className="dashboard-workspace">
          <header className="dashboard-header">
            <div className="dashboard-header-left">
              <button
                className="sidebar-menu-button"
                type="button"
                onClick={toggleNavigation}
                aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"}
                aria-expanded={mobileMenuOpen}
                aria-controls="dashboard-navigation"
              >
                <Menu aria-hidden="true" size={18} />
              </button>
              <div className="dashboard-header-context">
                <span className="dashboard-brand-title">{currentTitle}</span>
                <span className="dashboard-brand-subtitle">
                  Peace Forum Information Management System
                </span>
              </div>
            </div>

            <div className="dashboard-user">
              {canReadNotifications ? (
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
              <div className="profile-menu-wrap">
                <button
                  className="user-avatar"
                  type="button"
                  onClick={() => {
                    if (activePhotoUrl) {
                      openSelfPreview();
                    } else {
                      setProfileMenuOpen((open) => !open);
                    }
                  }}
                  aria-label={
                    activePhotoUrl
                      ? `View larger profile photo for ${userName}`
                      : "Open my profile menu"
                  }
                  title={activePhotoUrl ? "Click to enlarge profile photo" : "Account menu"}
                >
                  {activePhotoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- authenticated actor profile photo stream
                    <img
                      src={activePhotoUrl}
                      alt={`${userName} profile photo`}
                      onError={() => setFailedPhotoUrl(activePhotoUrl)}
                    />
                  ) : (
                    <UserRound aria-hidden="true" size={19} />
                  )}
                </button>
                <button
                  type="button"
                  className="user-details"
                  style={{
                    background: "transparent",
                    border: 0,
                    color: "inherit",
                    textAlign: "left",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "2px 4px",
                  }}
                  onClick={() => setProfileMenuOpen((open) => !open)}
                  aria-label="Open account menu"
                  aria-haspopup="menu"
                  aria-expanded={profileMenuOpen}
                >
                  <span style={{ display: "grid", gap: 2 }}>
                    <strong>{userName}</strong>
                    <span>{userEmail}</span>
                  </span>
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
                {profileMenuOpen ? (
                  <div className="profile-menu" role="menu">
                    <span className="profile-menu-name">{userName}</span>
                    <span className="profile-menu-email">{userEmail}</span>
                    {activePhotoUrl ? (
                      <button
                        className="profile-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          openSelfPreview();
                        }}
                      >
                        <Expand aria-hidden="true" size={15} />
                        View larger photo
                      </button>
                    ) : null}
                    <Link
                      className="profile-menu-item"
                      href="/dashboard/profile"
                      role="menuitem"
                      onClick={() => setProfileMenuOpen(false)}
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
                ) : null}
              </div>
            </div>
          </header>

          {signOutError ? (
            <p className="dashboard-signout-error" role="alert">
              {signOutError}
            </p>
          ) : null}

          <main className={`dashboard-main${isMessaging ? " is-messaging" : ""}`}>{children}</main>
        </div>
      </div>
    </div>
  );
}

export function DashboardShell(props: DashboardShellProps) {
  return (
    <ProfileImagePreviewProvider>
      <DashboardShellContent {...props} />
    </ProfileImagePreviewProvider>
  );
}
