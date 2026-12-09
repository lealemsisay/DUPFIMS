"use client";

import {
  Bell,
  Building2,
  ChartNoAxesCombined,
  ClipboardList,
  Gauge,
  Mail,
  Menu,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  UsersRound,
  X,
  LogOut,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useRef } from "react";
import type { ReactNode } from "react";
import { canAccessDashboardRoute } from "@/lib/module-access";
import { EXECUTIVE_MEMBER_ROLES } from "@/lib/executive-roles";
import { ProfilePhotoImage } from "./profile-photo-image";

const navigation = [
  { label: "Dashboard", href: "/dashboard", icon: Gauge },
  { label: "Student Management", href: "/dashboard/students", icon: UsersRound },
  {
    label: "Disciplinary Cases",
    href: "/dashboard/cases",
    icon: ShieldAlert,
  },
  {
    label: "Forwarded Cases",
    href: "/dashboard/forwarded-cases",
    icon: ClipboardList,
  },
  {
    label: "Information Flow",
    href: "/dashboard/information",
    icon: ClipboardList,
  },
  { label: "Notifications", href: "/dashboard/notifications", icon: Bell },
  { label: "Messages", href: "/dashboard/messages", icon: Mail },
  {
    label: "Reports and Analytics",
    href: "/dashboard/reports",
    icon: ChartNoAxesCombined,
  },
  { label: "User Management", href: "/dashboard/users", icon: UserRound },
  { label: "Campus Management", href: "/dashboard/campuses", icon: Building2 },
  // Account Requests: available to authorized creators (users:request).
  // Account Approvals: strictly President's Office Chairman (users:approve).
  { label: "Account Requests", href: "/dashboard/account-requests", icon: UserRound },
  { label: "Account Approvals", href: "/dashboard/account-approvals", icon: ShieldCheck },
  { label: "University Settings", href: "/dashboard/settings", icon: Settings },
  { label: "Audit Logs", href: "/dashboard/audit-logs", icon: ShieldCheck },
  { label: "My Profile", href: "/dashboard/profile", icon: UserRound },
  {
    label: "PF Executive Members",
    href: "/dashboard/executive-members",
    icon: UsersRound,
    roles: [...EXECUTIVE_MEMBER_ROLES],
  },
];

function routeFromHref(href: string) {
  return href === "/dashboard" ? "dashboard" : href.replace(/^\/dashboard\//, "");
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
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const pathname = usePathname();
  const router = useRouter();
  const sidebarRef = useRef<HTMLElement | null>(null);
  const isMessaging = pathname === "/dashboard/messages";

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
    async function loadUnreadCount() {
      try {
        const result = await fetch("/api/notifications", {
          cache: "no-store",
        });
        if (result.ok) {
          const data = await result.json();
          const unread = data.notifications.filter(
            (n: { readAt: string | null }) => !n.readAt
          ).length;
          setUnreadNotificationCount(
            unread > 9 ? "9+" : unread
          );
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
          {mobileMenuOpen || sidebarCollapsed ? (
            <Menu aria-hidden="true" size={18} />
          ) : (
            <X aria-hidden="true" size={18} />
          )}
        </button>
        <Link className="dashboard-brand" href="/dashboard">
          <span className="brand-crest" aria-hidden="true">
            <Image
              src="/images/dilla-university-logo.jpg"
              alt=""
              width={38}
              height={48}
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
          <div className="profile-menu-wrap">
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
                fallback={<UserRound aria-hidden="true" size={19} />}
              />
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
          className={`dashboard-sidebar${mobileMenuOpen ? " is-open" : ""} ${sidebarCollapsed ? " collapsed" : ""}`}
          id="dashboard-navigation"
        >
          <div className="sidebar-brand">
            <span className="brand-crest sidebar-brand-crest" aria-hidden="true">
              <Image
                src="/images/dilla-university-logo.jpg"
                alt=""
                width={34}
                height={34}
              />
            </span>
            {sidebarCollapsed ? (
              <span className="sidebar-brand-icon">D</span>
            ) : (
              <span>
                Dilla University
                <small className="sidebar-label">Main menu</small>
              </span>
            )}
          </div>
          <nav className="dashboard-nav" aria-label="Main navigation">
            {navigation
              .filter((route) =>
                route.roles
                  ? route.roles.some((role) => roles.includes(role))
                  : canAccessDashboardRoute(routeFromHref(route.href), permissions),
              )
              .map(({ label, href, icon: Icon }) => {
                const isActive =
                  pathname === href ||
                  (href !== "/dashboard" && pathname.startsWith(`${href}/`));
                const displayLabel =
                  href === "/dashboard/audit-logs" && !permissions.includes("audit:read")
                    ? "My Audit History"
                    : label;
                return (
                  <Link
                    className={`dashboard-nav-link${isActive ? " is-active" : ""}`}
                    href={href}
                    key={label}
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
                );
              })}
          </nav>
        </aside>
        <main
          className={`dashboard-main${isMessaging ? " is-messaging" : ""}`}
        >
          {children}
        </main>
      </div>

    </div>
  );
}
