"use client";

import {
  Bell,
  Building2,
  ChartNoAxesCombined,
  ClipboardList,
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
import { useEffect, useState, useRef } from "react";
import type { ReactNode } from "react";
import { canAccessDashboardRoute } from "@/lib/module-access";

const navigation = [
  { label: "Dashboard", href: "/dashboard", icon: Gauge, group: 1 },
  { label: "Student Management", href: "/dashboard/students", icon: UsersRound, group: 1 },
  {
    label: "Disciplinary Cases",
    href: "/dashboard/cases",
    icon: ShieldAlert,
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
  // Account Approvals: strictly President's Office Chairman (users:approve).
  { label: "Account Requests", href: "/dashboard/account-requests", icon: UserRound, group: 3 },
  { label: "Account Approvals", href: "/dashboard/account-approvals", icon: ShieldCheck, group: 3 },
  { label: "University Settings", href: "/dashboard/settings", icon: Settings, group: 3 },
  { label: "Audit Logs", href: "/dashboard/audit-logs", icon: ShieldCheck, group: 3 },
  { label: "My Profile", href: "/dashboard/profile", icon: UserRound, group: 3 },
];

function routeFromHref(href: string) {
  return href === "/dashboard" ? "dashboard" : href.replace(/^\/dashboard\//, "");
}

type DashboardShellProps = {
  children: ReactNode;
  userName: string;
  userEmail: string;
  permissions: string[];
  photoUrl?: string | null;
};

export function DashboardShell({
  children,
  userName,
  userEmail,
  permissions,
  photoUrl = null,
}: DashboardShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [compactViewport, setCompactViewport] = useState(false);
  const [signOutError, setSignOutError] = useState<string>();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState<number | string>(0);
  const [failedPhotoUrl, setFailedPhotoUrl] = useState<string | null>(null);
  const pathname = usePathname();
  const router = useRouter();
  const navScrollRef = useRef<HTMLElement | null>(null);
  const activePhotoUrl = photoUrl && photoUrl !== failedPhotoUrl ? photoUrl : null;

  const visibleNavigation = navigation.filter(({ href }) =>
    canAccessDashboardRoute(routeFromHref(href), permissions),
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
    const element = navScrollRef.current;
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
    const element = navScrollRef.current;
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
    async function loadUnreadCount() {
      try {
        const result = await fetch("/api/notifications", {
          cache: "no-store",
        });
        if (result.ok) {
          const data = await result.json();
          const unread = data.notifications.filter(
            (n: { readAt: string | null }) => !n.readAt,
          ).length;
          setUnreadNotificationCount(unread > 9 ? "9+" : unread);
        }
      } catch {
        setUnreadNotificationCount(0);
      }
    }
    loadUnreadCount();
  }, []);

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

  return (
    <div className="dashboard-root">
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
            ref={navScrollRef}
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
              <Link
                className="sidebar-footer-user"
                href="/dashboard/profile"
                onClick={() => setMobileMenuOpen(false)}
                title={sidebarCollapsed ? `${userName} (${userEmail})` : undefined}
              >
                <span className="sidebar-footer-avatar" aria-hidden="true">
                  {activePhotoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- authenticated actor profile photo stream
                    <img
                      src={activePhotoUrl}
                      alt=""
                      onError={() => setFailedPhotoUrl(activePhotoUrl)}
                    />
                  ) : (
                    <UserRound size={16} />
                  )}
                </span>
                {sidebarCollapsed ? null : (
                  <span className="sidebar-footer-meta">
                    <strong>{userName}</strong>
                    <span>{userEmail}</span>
                  </span>
                )}
              </Link>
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
                className="sidebar-menu-button mobile-only-menu-button"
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
              <div className="profile-menu-wrap">
                <button
                  className="user-avatar"
                  type="button"
                  onClick={() => setProfileMenuOpen((open) => !open)}
                  aria-label="Open my profile menu"
                  aria-haspopup="menu"
                  aria-expanded={profileMenuOpen}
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
                {profileMenuOpen ? (
                  <div className="profile-menu" role="menu">
                    <span className="profile-menu-name">{userName}</span>
                    <span className="profile-menu-email">{userEmail}</span>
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

          <main className="dashboard-main">{children}</main>
        </div>
      </div>
    </div>
  );
}
