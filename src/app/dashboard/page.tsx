import {
  ArrowRight,
  Bell,
  Building2,
  CalendarDays,
  ChartNoAxesCombined,
  ClipboardCheck,
  ClipboardList,
  Database,
  FileClock,
  Mail,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserRound,
  UsersRound,
  UserX,
} from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppSession, getDashboardMetrics } from "@/lib/backend-api";
import { canAccessDashboardRoute } from "@/lib/module-access";

function formatActivity(action: string, entityType: string) {
  return `${action.replaceAll("_", " ")} · ${entityType.replaceAll("_", " ")}`;
}

const quickModules = [
  { route: "students", label: "Peace Forum Members", href: "/dashboard/students", icon: UsersRound, tone: "green" },
  { route: "cases", label: "Disciplinary Cases", href: "/dashboard/cases", icon: ShieldAlert, tone: "blue" },
  { route: "information", label: "Information Flow", href: "/dashboard/information", icon: ClipboardList, tone: "green-dark" },
  { route: "reports", label: "Reports and Analytics", href: "/dashboard/reports", icon: ChartNoAxesCombined, tone: "green-light" },
  { route: "users", label: "User Management", href: "/dashboard/users", icon: UserRound, tone: "green" },
  { route: "campuses", label: "Campus Management", href: "/dashboard/campuses", icon: Building2, tone: "blue" },
  { route: "messages", label: "Messages", href: "/dashboard/messages", icon: Mail, tone: "green-dark" },
  { route: "settings", label: "University Settings", href: "/dashboard/settings", icon: Settings, tone: "green-light" },
  { route: "audit-logs", label: "Audit Logs", href: "/dashboard/audit-logs", icon: ShieldCheck, tone: "green-dark" },
  { route: "profile", label: "My Profile", href: "/dashboard/profile", icon: UserRound, tone: "green" },
] as const;

export default async function DashboardPage() {
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (session.user.mustChangePassword) redirect("/change-password");

  const metrics = await getDashboardMetrics();
  const primaryRole = session.user.roles[0] ?? "Peace Forum member";
  const permissions = session.user.permissions;
  const dashboardIntro: Record<string, string> = {
    "Peace Forum President":
      "Organization-wide Peace Forum oversight across authorized campuses.",
    "Peace Forum Vice President":
      "Peace Forum leadership responsibilities and authorized information.",
    Secretary:
      "Coordination, records, and reporting available to your account.",
    "President's Representative":
      "Delegated campus responsibilities and authorized information.",
    "University President":
      "Institutional overview of information authorized for your office.",
    "University Vice President":
      "University Vice President workspace and personal notification inbox.",
    "President's Office Chairman":
      "Chair leadership of the University President's office and authorized information.",
    "President's Office Staff":
      "Authorized office workflows and forwarded information.",
    "System Administrator":
      "Technical administration and account management. Confidential case records are not available to this role.",
  };

  const permittedQuickModules = quickModules
    .filter((item) => canAccessDashboardRoute(item.route, permissions))
    .slice(0, 4);

  if (primaryRole === "System Administrator") {
    const system = metrics.systemAdmin;
    if (!system) {
      throw new Error("System administration metrics are unavailable.");
    }

    const systemCards = [
      { label: "Total user accounts", value: system.totalUsers, icon: UsersRound, ratio: 100, href: "/dashboard/users" },
      {
        label: "Active accounts",
        value: system.activeUsers,
        icon: UserCheck,
        ratio: system.totalUsers > 0 ? Math.round((system.activeUsers / system.totalUsers) * 100) : 0,
        href: "/dashboard/users",
      },
      {
        label: "Suspended accounts",
        value: system.suspendedUsers,
        icon: UserX,
        ratio: system.totalUsers > 0 ? Math.round((system.suspendedUsers / system.totalUsers) * 100) : 0,
        href: "/dashboard/users",
      },
      {
        label: "Total campuses",
        value: system.totalCampuses,
        icon: Building2,
        ratio: 100,
        href: canAccessDashboardRoute("campuses", permissions) ? "/dashboard/campuses" : null,
      },
    ];

    return (
      <div className="dashboard-layout-stack">
        <section className="dashboard-hero" aria-label="System administration banner">
          <div className="dashboard-hero-top">
            <div className="dashboard-hero-copy">
              <h1>System Administrator Dashboard</h1>
              <p>Technical account and system administration.</p>
              <span className="dashboard-hero-meta">
                <Database aria-hidden="true" size={14} />
                Database {system.databaseConnected ? "connected" : "unavailable"}
              </span>
            </div>
            <div className="dashboard-hero-actions">
              <Link className="dashboard-hero-action" href="/dashboard/users">
                User Management
              </Link>
              {canAccessDashboardRoute("campuses", permissions) ? (
                <Link className="dashboard-hero-action" href="/dashboard/campuses">
                  Campus Management
                </Link>
              ) : null}
            </div>
          </div>

          <div className="dashboard-hero-strip">
            {systemCards.map(({ label, value, icon: Icon }) => (
              <div className="dashboard-hero-stat" key={label}>
                <span className="dashboard-hero-stat-label">
                  <Icon aria-hidden="true" size={14} />
                  {label}
                </span>
                <strong className="dashboard-hero-stat-value">
                  {value.toLocaleString()}
                </strong>
              </div>
            ))}
          </div>
        </section>

        <section className="metric-grid metric-grid-4" aria-label="System administration overview">
          {systemCards.map(({ label, value, icon: Icon, ratio, href }, index) => {
            const cardInner = (
              <>
                <div className="metric-card-top">
                  <span className={`metric-card-icon${index % 2 === 1 ? " is-blue" : ""}`}>
                    <Icon aria-hidden="true" size={18} />
                  </span>
                  <span className="metric-share-label">{ratio}%</span>
                </div>
                <strong className="metric-value">{value.toLocaleString()}</strong>
                <span className="metric-label">{label}</span>
                <div className="metric-progress-track" aria-hidden="true">
                  <div
                    className={`metric-progress-fill${index % 2 === 1 ? " is-blue" : ""}`}
                    style={{ width: `${Math.max(4, Math.min(100, ratio))}%` }}
                  />
                </div>
              </>
            );
            return href ? (
              <Link className="metric-card metric-card-link" href={href} key={label}>
                {cardInner}
              </Link>
            ) : (
              <div className="metric-card" key={label}>
                {cardInner}
              </div>
            );
          })}
        </section>

        <div className="dashboard-split-lower">
          <section className="dashboard-section" aria-labelledby="admin-quick-title">
            <div className="section-heading">
              <div>
                <h2 id="admin-quick-title">Administration</h2>
                <span>Permitted workspaces</span>
              </div>
            </div>
            <div className="quick-actions-grid">
              {permittedQuickModules.map(({ label, href, icon: Icon, tone }) => (
                <Link className={`quick-action-tile is-${tone}`} href={href} key={label}>
                  <Icon aria-hidden="true" size={20} />
                  <strong>{label}</strong>
                </Link>
              ))}
            </div>
          </section>

          <section className="dashboard-section" aria-labelledby="system-activity-title">
            <div className="section-heading">
              <div>
                <h2 id="system-activity-title">Recent account and campus administration</h2>
                <span>Audited activity</span>
              </div>
              <Link className="section-link" href="/dashboard/audit-logs">
                Audit Logs
              </Link>
            </div>
            {system.recentAdminActivities.length === 0 ? (
              <div className="empty-state">
                <FileClock aria-hidden="true" size={25} />
                <p>No account or campus administration activity has been recorded.</p>
              </div>
            ) : (
              <div className="activity-list">
                {system.recentAdminActivities.map((activity) => (
                  <div className="activity-row" key={activity.id}>
                    <span className="activity-dot" aria-hidden="true" />
                    <div className="activity-copy">
                      <p>
                        {formatActivity(activity.action, activity.entityType)}
                        {activity.actor
                          ? ` · by ${activity.actor.username}`
                          : " · not signed in"}
                      </p>
                      <time dateTime={activity.createdAt.toISOString()}>
                        {activity.createdAt.toLocaleString()}
                      </time>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  const totalCasesCount = metrics.cases ?? 0;
  const metricCards = [
    {
      label: "Registered students",
      value: metrics.students,
      icon: UsersRound,
      href: "/dashboard/students",
      ratio: metrics.students === null ? 0 : 100,
    },
    {
      label: "Disciplinary cases",
      value: metrics.cases,
      icon: ShieldAlert,
      href: "/dashboard/cases",
      ratio: metrics.cases === null ? 0 : 100,
    },
    {
      label: "Open cases",
      value: metrics.openCases,
      icon: FileClock,
      href: "/dashboard/cases?status=OPEN",
      ratio:
        metrics.openCases === null || totalCasesCount === 0
          ? 0
          : Math.round((metrics.openCases / totalCasesCount) * 100),
    },
    {
      label: "Resolved cases",
      value: metrics.resolvedCases,
      icon: ClipboardCheck,
      href: "/dashboard/cases?status=RESOLVED",
      ratio:
        metrics.resolvedCases === null || totalCasesCount === 0
          ? 0
          : Math.round((metrics.resolvedCases / totalCasesCount) * 100),
    },
    {
      label: "Pending submissions",
      value: metrics.pendingSubmissions,
      icon: Bell,
      href: "/dashboard/information?status=PENDING",
      ratio: metrics.pendingSubmissions === null ? 0 : metrics.pendingSubmissions > 0 ? 60 : 0,
    },
  ];

  function activityHref(entityType: string) {
    const type = entityType.toLocaleLowerCase("en-US");
    if (type.includes("student")) return "/dashboard/students";
    if (type.includes("case") || type.includes("disciplin")) {
      return "/dashboard/cases";
    }
    if (type.includes("submission") || type.includes("information")) {
      return "/dashboard/information";
    }
    if (type.includes("notification")) return "/dashboard/notifications";
    if (type.includes("message")) return "/dashboard/messages";
    if (type.includes("campus")) return "/dashboard/campuses";
    if (type.includes("user") || type.includes("account")) {
      return "/dashboard/users";
    }
    if (type.includes("setting")) return "/dashboard/settings";
    return "/dashboard/reports";
  }

  const maxCampusStudents = Math.max(
    1,
    ...metrics.campuses.map((c) => (typeof c.students === "number" ? c.students : 0)),
  );

  const heroSummaryStats = [
    { label: "Campus overview", value: metrics.campuses.length.toLocaleString(), icon: Building2 },
    {
      label: "Open cases",
      value: metrics.openCases === null ? "Restricted" : metrics.openCases.toLocaleString(),
      icon: FileClock,
    },
    {
      label: "Resolved cases",
      value: metrics.resolvedCases === null ? "Restricted" : metrics.resolvedCases.toLocaleString(),
      icon: ClipboardCheck,
    },
    {
      label: "Pending submissions",
      value:
        metrics.pendingSubmissions === null
          ? "Restricted"
          : metrics.pendingSubmissions.toLocaleString(),
      icon: Bell,
    },
  ];

  const actionStripItems = [
    canAccessDashboardRoute("cases", permissions)
      ? {
          title: "Open cases",
          count: metrics.openCases === null ? "Restricted" : metrics.openCases.toLocaleString(),
          href: "/dashboard/cases?status=OPEN",
          cta: "Disciplinary Cases",
          icon: FileClock,
          tone: "green" as const,
        }
      : null,
    canAccessDashboardRoute("information", permissions)
      ? {
          title: "Pending submissions",
          count:
            metrics.pendingSubmissions === null
              ? "Restricted"
              : metrics.pendingSubmissions.toLocaleString(),
          href: "/dashboard/information?status=PENDING",
          cta: "Information Flow",
          icon: ClipboardList,
          tone: "blue" as const,
        }
      : null,
    canAccessDashboardRoute("notifications", permissions)
      ? {
          title: "Notifications",
          count: metrics.notifications.length.toLocaleString(),
          href: "/dashboard/notifications",
          cta: "Notifications",
          icon: Bell,
          tone: "green-dark" as const,
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);

  return (
    <div className="dashboard-layout-stack">
      {/* Band 1: Hero Welcome Banner + 4-column embedded overview strip */}
      <section className="dashboard-hero" aria-label="Role overview banner">
        <div className="dashboard-hero-top">
          <div className="dashboard-hero-copy">
            <h1>{primaryRole} Dashboard</h1>
            <p>
              {dashboardIntro[primaryRole] ??
                `${primaryRole} workspace and authorized responsibilities.`}
            </p>
            <span className="dashboard-hero-meta">
              <CalendarDays aria-hidden="true" size={14} />
              Live university data
            </span>
          </div>
          <div className="dashboard-hero-actions">
            {canAccessDashboardRoute("reports", permissions) ? (
              <Link className="dashboard-hero-action" href="/dashboard/reports">
                Reports and Analytics
              </Link>
            ) : null}
            <Link className="dashboard-hero-action" href="/dashboard/profile">
              My Profile
            </Link>
          </div>
        </div>

        <div className="dashboard-hero-strip">
          {heroSummaryStats.map(({ label, value, icon: Icon }) => (
            <div className="dashboard-hero-stat" key={label}>
              <span className="dashboard-hero-stat-label">
                <Icon aria-hidden="true" size={14} />
                {label}
              </span>
              <strong className="dashboard-hero-stat-value">{value}</strong>
            </div>
          ))}
        </div>
      </section>

      {/* Band 2: KPI Metric Cards Row */}
      <section className="metric-grid" aria-label="University overview">
        {metricCards.map(({ label, value, icon: Icon, href, ratio }, index) => {
          const isBlue = index % 2 === 1;
          const content = (
            <>
              <div className="metric-card-top">
                <span className={`metric-card-icon${isBlue ? " is-blue" : ""}`}>
                  <Icon aria-hidden="true" size={17} />
                </span>
                {value !== null && metrics.cases !== null && (label === "Open cases" || label === "Resolved cases") ? (
                  <span className="metric-share-label">{ratio}%</span>
                ) : null}
              </div>
              <strong
                className={
                  value === null ? "metric-value metric-restricted" : "metric-value"
                }
              >
                {value === null ? "Restricted" : value.toLocaleString()}
              </strong>
              <span className="metric-label">{label}</span>
              <div className="metric-progress-track" aria-hidden="true">
                <div
                  className={`metric-progress-fill${isBlue ? " is-blue" : ""}`}
                  style={{
                    width: value === null ? "0%" : `${Math.max(value > 0 ? 8 : 0, Math.min(100, ratio))}%`,
                  }}
                />
              </div>
            </>
          );
          return value === null ? (
            <div className="metric-card" key={label}>
              {content}
            </div>
          ) : (
            <Link
              className="metric-card metric-card-link"
              href={href}
              key={label}
              aria-label={`Open ${label}`}
            >
              {content}
            </Link>
          );
        })}
      </section>

      {/* Band 3: Asymmetric 2-column split (Campus Overview bars + Recent Activity feed) */}
      <div className="dashboard-split-analytics">
        <section className="dashboard-section" aria-labelledby="campus-title">
          <div className="section-heading">
            <div>
              <h2 id="campus-title">Campus overview</h2>
              <span>{metrics.campuses.length} accessible</span>
            </div>
            {canAccessDashboardRoute("campuses", permissions) ? (
              <Link className="section-link" href="/dashboard/campuses">
                Campus Management
              </Link>
            ) : null}
          </div>

          {metrics.campuses.length === 0 ? (
            <div className="empty-state">
              <Building2 aria-hidden="true" size={25} />
              <p>
                No campus access is assigned to this account yet. Contact a
                system administrator to request an assignment.
              </p>
              {canAccessDashboardRoute("campuses", permissions) ? (
                <Link className="module-action-link" href="/dashboard/campuses">
                  Open campus management
                </Link>
              ) : null}
            </div>
          ) : (
            <div className="campus-bars-list">
              {metrics.campuses.map((campus, index) => {
                const count = typeof campus.students === "number" ? campus.students : 0;
                const widthPercent =
                  campus.students === null
                    ? 0
                    : Math.max(count > 0 ? 12 : 4, Math.round((count / maxCampusStudents) * 100));
                const barContent = (
                  <>
                    <div className="campus-bar-header">
                      <span>
                        <strong>{campus.name}</strong> · {campus.code}
                      </span>
                      <span className="campus-counts">
                        {campus.students === null
                          ? "student data restricted"
                          : `${campus.students.toLocaleString()} students`}
                      </span>
                    </div>
                    <div className="campus-bar-track" aria-hidden="true">
                      <div
                        className={`campus-bar-fill${index % 2 === 1 ? " is-blue" : ""}`}
                        style={{ width: `${widthPercent}%` }}
                      />
                    </div>
                  </>
                );
                return canAccessDashboardRoute("campuses", permissions) ? (
                  <Link
                    className="campus-bar-item"
                    href={`/dashboard/campuses?campus=${encodeURIComponent(campus.id)}`}
                    key={campus.id}
                  >
                    {barContent}
                  </Link>
                ) : (
                  <div className="campus-bar-item" key={campus.id}>
                    {barContent}
                  </div>
                );
              })}
            </div>
          )}

          <div className="dashboard-summary-tiles">
            <div className="summary-mini-tile">
              <span>Registered students</span>
              <strong>
                {metrics.students === null ? "Restricted" : metrics.students.toLocaleString()}
              </strong>
            </div>
            <div className="summary-mini-tile">
              <span>Disciplinary cases</span>
              <strong>
                {metrics.cases === null ? "Restricted" : metrics.cases.toLocaleString()}
              </strong>
            </div>
            <div className="summary-mini-tile">
              <span>Open cases</span>
              <strong>
                {metrics.openCases === null ? "Restricted" : metrics.openCases.toLocaleString()}
              </strong>
            </div>
            <div className="summary-mini-tile">
              <span>Resolved cases</span>
              <strong>
                {metrics.resolvedCases === null
                  ? "Restricted"
                  : metrics.resolvedCases.toLocaleString()}
              </strong>
            </div>
          </div>
        </section>

        <section className="dashboard-section dashboard-feed-card" aria-labelledby="activity-title">
          <div className="section-heading">
            <div>
              <h2 id="activity-title">Recent activity</h2>
              <span>Account activity</span>
            </div>
          </div>
          {metrics.activities.length === 0 ? (
            <div className="empty-state">
              <FileClock aria-hidden="true" size={25} />
              <p>There is no recorded activity for this account yet.</p>
            </div>
          ) : (
            <div className="activity-list">
              {metrics.activities.map((activity) => (
                <Link
                  className="activity-row activity-row-link"
                  href={activityHref(activity.entityType)}
                  key={activity.id}
                >
                  <span className="activity-dot" aria-hidden="true" />
                  <div className="activity-copy">
                    <p>{formatActivity(activity.action, activity.entityType)}</p>
                    <time dateTime={activity.createdAt.toISOString()}>
                      {activity.createdAt.toLocaleString()}
                    </time>
                  </div>
                </Link>
              ))}
            </div>
          )}
          <div className="section-footer-link">
            <Link href="/dashboard/audit-logs">
              {permissions.includes("audit:read") ? "Audit Logs" : "My Audit History"}
            </Link>
          </div>
        </section>
      </div>

      {/* Band 4: 2-Column Split (Permitted Modules Grid + Notifications) */}
      <div className="dashboard-split-lower">
        <section className="dashboard-section" aria-labelledby="modules-title">
          <div className="section-heading">
            <div>
              <h2 id="modules-title">Dashboard</h2>
              <span>{primaryRole}</span>
            </div>
          </div>
          <div className="quick-actions-grid">
            {permittedQuickModules.map(({ label, href, icon: Icon, tone }) => (
              <Link className={`quick-action-tile is-${tone}`} href={href} key={label}>
                <Icon aria-hidden="true" size={20} />
                <strong>{label}</strong>
              </Link>
            ))}
          </div>
        </section>

        <section className="dashboard-section" aria-labelledby="notifications-title">
          <div className="section-heading">
            <div>
              <h2 id="notifications-title">Notifications</h2>
              <span>{metrics.notifications.length} recent</span>
            </div>
            {permissions.includes("notifications:read") ? (
              <Link className="section-link" href="/dashboard/notifications">
                Notifications
              </Link>
            ) : null}
          </div>
          {!session.user.permissions.includes("notifications:read") ? (
            <div className="empty-state">
              <Bell aria-hidden="true" size={25} />
              <p>Your role does not include notification access.</p>
            </div>
          ) : metrics.notifications.length === 0 ? (
            <div className="empty-state">
              <Bell aria-hidden="true" size={25} />
              <p>You have no notifications.</p>
            </div>
          ) : (
            <div className="activity-list">
              {metrics.notifications.map((notification) => (
                <Link
                  className="activity-row activity-row-link"
                  href="/dashboard/notifications"
                  key={notification.id}
                >
                  <span className="activity-dot" aria-hidden="true" />
                  <div className="activity-copy">
                    <p>
                      <strong>{notification.title}</strong>
                      {notification.message ? ` — ${notification.message}` : ""}
                    </p>
                    <time dateTime={notification.createdAt.toISOString()}>
                      {notification.createdAt.toLocaleDateString()}
                      {notification.readAt ? "" : " · Unread"}
                    </time>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Band 5: Bottom Action Attention Strip */}
      {actionStripItems.length > 0 ? (
        <section className="dashboard-section" aria-label="Pending queues">
          <div className="pending-strip-grid">
            {actionStripItems.map(({ title, count, href, cta, icon: Icon, tone }) => (
              <div className={`pending-strip-card is-${tone}`} key={title}>
                <div className="pending-strip-head">
                  <span className="pending-strip-icon">
                    <Icon aria-hidden="true" size={16} />
                  </span>
                  <strong className="pending-strip-count">{count}</strong>
                </div>
                <h3>{title}</h3>
                <Link className="pending-strip-cta" href={href}>
                  <span>{cta}</span>
                  <ArrowRight aria-hidden="true" size={14} />
                </Link>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
