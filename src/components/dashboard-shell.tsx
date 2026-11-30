"use client";

import {
  Bell,
  Building2,
  ChartNoAxesCombined,
  ClipboardList,
  FileText,
  Gauge,
  Mail,
  Menu,
  Settings,
  ShieldAlert,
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

const navigation = [
  { label: "Dashboard", href: "/dashboard", icon: Gauge, permission: "dashboard:read" },
  { label: "Student Management", href: "/dashboard/students", icon: UsersRound, permission: "student:read" },
  {
    label: "Disciplinary Cases",
    href: "/dashboard/cases",
    icon: ShieldAlert,
    permission: "case:read",
  },
  {
    label: "Information Flow",
    href: "/dashboard/information",
    icon: ClipboardList,
    permission: "information:read",
  },
  { label: "Notifications", href: "/dashboard/notifications", icon: Bell, permission: "notifications:read" },
  { label: "Messages", href: "/dashboard/messages", icon: Mail, permission: "messages:read" },
  {
    label: "Reports and Analytics",
    href: "/dashboard/reports",
    icon: ChartNoAxesCombined,
    permission: "reports:read",
  },
  { label: "User Management", href: "/dashboard/users", icon: UserRound, permission: "users:read" },
  { label: "Campus Management", href: "/dashboard/campuses", icon: Building2, permission: "campuses:manage" },
  { label: "Account Requests", href: "/dashboard/account-requests", icon: UserRound, permission: "users:request" },
  { label: "University Settings", href: "/dashboard/settings", icon: Settings, permission: "settings:manage" },
  { label: "My Profile", href: "/dashboard/profile", icon: FileText },
];

type DashboardShellProps = {
  children: ReactNode;
  userName: string;
  userEmail: string;
  permissions: string[];
};

export function DashboardShell({
  children,
  userName,
  userEmail,
  permissions,
}: DashboardShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [compactViewport, setCompactViewport] = useState(false);
  const [signOutError, setSignOutError] = useState<string>();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isSigningOutAll, setIsSigningOutAll] = useState(false);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const pathname = usePathname();
  const router = useRouter();
  const sidebarRef = useRef<HTMLElement | null>(null);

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

  async function handleSignOutAll() {
    setSignOutError(undefined);
    setIsSigningOutAll(true);
    try {
      const response = await fetch("/api/auth/logout-all", { method: "POST" });
      if (!response.ok) {
        setSignOutError("Unable to sign out everywhere. Please try again.");
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setSignOutError("Unable to sign out everywhere. Please try again.");
    } finally {
      setIsSigningOutAll(false);
    }
  }

  return (
    <div className="dashboard-root">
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
          <Link
            className="user-avatar"
            href="/dashboard/profile"
            aria-label="Open my profile"
          >
            <UserRound aria-hidden="true" size={19} />
          </Link>
          <span className="user-details">
            <strong>{userName}</strong>
            <span>{userEmail}</span>
          </span>
          <button
            className="signout-button"
            type="button"
            onClick={handleSignOut}
            disabled={isSigningOut || isSigningOutAll}
          >
            <LogOut aria-hidden="true" size={15} />
            {isSigningOut ? "Signing out..." : "Sign out"}
          </button>
          <button
            className="signout-button"
            type="button"
            onClick={handleSignOutAll}
            disabled={isSigningOut || isSigningOutAll}
            title="End every active session for this account"
          >
            <LogOut aria-hidden="true" size={15} />
            {isSigningOutAll ? "Ending sessions..." : "Sign out everywhere"}
          </button>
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
              .filter(({ permission }) => !permission || permissions.includes(permission))
              .map(({ label, href, icon: Icon }) => {
                const isActive =
                  pathname === href ||
                  (href !== "/dashboard" && pathname.startsWith(`${href}/`));
                return (
                  <Link
                    className={`dashboard-nav-link${isActive ? " is-active" : ""}`}
                    href={href}
                    key={label}
                    scroll={false}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setMobileMenuOpen(false)}
                    title={sidebarCollapsed ? label : undefined}
                  >
                    <Icon
                      className="dashboard-nav-icon"
                      aria-hidden="true"
                      size={17}
                    />
                    {sidebarCollapsed ? null : <span>{label}</span>}
                  </Link>
                );
              })}
          </nav>
        </aside>
        <main className="dashboard-main">{children}</main>
      </div>

    </div>
  );
}
