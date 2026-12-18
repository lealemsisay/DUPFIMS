import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  Bell,
  Building2,
  ChartNoAxesCombined,
  ClipboardList,
  FileText,
  Mail,
  ShieldAlert,
  UsersRound,
} from "lucide-react";
import { UserManagement } from "@/components/user-management";
import { UserDirectoryReadonly } from "@/components/user-directory-readonly";
import { CampusManagement } from "@/components/campus-management";
import { AccountRequestWorkspace } from "@/components/account-request-workspace";
import { AccountApprovalWorkspace } from "@/components/account-approval-workspace";
import { NotificationsWorkspace } from "@/components/notifications-workspace";
import { getAppSession } from "@/lib/backend-api";
import { CasesList } from "@/components/cases-list";
import { InformationWorkspace } from "@/components/information-workspace";
import { MessagesWorkspace } from "@/components/messages-workspace";
import { ReportsWorkspace } from "@/components/reports-workspace";
import { ProfileWorkspace } from "@/components/profile-workspace";
import { AuditLogsWorkspace } from "@/components/audit-logs-workspace";
import { canAccessDashboardRoute } from "@/lib/module-access";

const modules = {
  cases: {
    title: "Disciplinary Case Management",
    description:
      "Authorized case records, review queues, and case-management actions will be available here.",
    icon: ShieldAlert,
  },
  information: {
    title: "Information Flow",
    description:
      "Peace Forum information submissions, review workflow, and leadership forwarding.",
    icon: ClipboardList,
  },
  "forwarded-information": {
    title: "Forwarded Information",
    description:
      "Information formally forwarded by the Peace Forum President to university leadership.",
    icon: ClipboardList,
  },
  notifications: {
    title: "Notifications",
    description:
      "Your notification inbox, read status, and notification actions will be available here.",
    icon: Bell,
  },
  messages: {
    title: "Messages",
    description:
      "Your university messages and conversations will be available here.",
    icon: Mail,
  },
  reports: {
    title: "Reports and Analytics",
    description:
      "Authorized reports and university analytics will be available here.",
    icon: ChartNoAxesCombined,
  },
  users: {
    title: "User Management",
    description:
      "User accounts, role assignments, and account-management actions will be available here.",
    icon: UsersRound,
  },
  "account-requests": {
    title: "Account Requests",
    description: "Submit and track approval of requested accounts.",
    icon: UsersRound,
  },
  "account-approvals": {
    title: "Account Approval",
    description: "Review pending account requests.",
    icon: UsersRound,
  },
  campuses: {
    title: "Campus Management",
    description:
      "Campus records, assignments, and campus-management actions will be available here.",
    icon: Building2,
  },
  profile: {
    title: "My Profile",
    description:
      "Your account information and profile settings will be available here.",
    icon: FileText,
  },
  "audit-logs": {
    title: "Audit Logs",
    description: "Immutable audit history and authorization decisions.",
    icon: ClipboardList,
  },
} as const;

export default async function DashboardModulePage({
  params,
}: {
  params: Promise<{ module: string }>;
}) {
  const { module } = await params;
  const page = modules[module as keyof typeof modules];
  if (!page) notFound();

  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!canAccessDashboardRoute(module, session.user.permissions)) {
    notFound();
  }

  // ---------- CASES MODULE ----------
  if (module === "cases") {
    const canManage = session.user.permissions.includes("case:manage");
    return (
      <section className="module-page" aria-labelledby="module-title">
        <div className="dashboard-welcome">
          <div>
            <h1 id="module-title">{page.title}</h1>
            <p>Peace Forum Information Management System</p>
          </div>
        </div>
        <CasesList canManage={canManage} />
      </section>
    );
  }

  if (module === "users") {
    const managerRole = session.user.roles.find(
      (role) =>
        role === "System Administrator" ||
        role === "Peace Forum President" ||
        role === "University President",
    ) as "System Administrator" | "Peace Forum President" | "University President" | undefined;
    if (managerRole && session.user.permissions.includes("users:manage")) {
      return <UserManagement managerRole={managerRole} />;
    }
    if (session.user.permissions.includes("users:read")) {
      return <UserDirectoryReadonly />;
    }
    if (session.user.permissions.includes("users:request")) {
      return <AccountRequestWorkspace />;
    }
    notFound();
  }
  if (module === "account-requests") return <AccountRequestWorkspace />;
  if (module === "account-approvals") {
    const approverRole = session.user.roles.find(
      (role) =>
        role === "University President" ||
        role === "President's Office Chairman",
    ) as "University President" | "President's Office Chairman" | undefined;
    if (!approverRole || !session.user.permissions.includes("users:approve")) {
      notFound();
    }
    return <AccountApprovalWorkspace approverRole={approverRole} />;
  }
  if (module === "campuses") return <CampusManagement />;
  if (module === "notifications") return <NotificationsWorkspace />;
  if (module === "information") return <InformationWorkspace currentUserId={session.user.id} mode="forum" />;
  if (module === "forwarded-information") return <InformationWorkspace currentUserId={session.user.id} mode="forwarded" />;
  if (module === "messages") {
    return (
      <MessagesWorkspace
        currentUserId={session.user.id}
        initialCanSend={session.user.permissions.includes("messages:send")}
        currentUser={{
          id: session.user.id,
          fullName: session.user.name ?? session.user.email ?? "You",
          roles: session.user.roles,
          hasPhoto: session.user.hasPhoto,
        }}
      />
    );
  }
  if (module === "reports") {
    return (
      <section className="module-page" aria-labelledby="module-title">
        <ReportsWorkspace />
      </section>
    );
  }
  if (module === "profile") {
    return (
      <section className="module-page" aria-labelledby="module-title">
        <ProfileWorkspace />
      </section>
    );
  }
  if (module === "audit-logs") return <AuditLogsWorkspace />;

  
  // ---------- OTHER MODULES (placeholder) ----------
  const Icon = page.icon;

  return (
    <section className="module-page" aria-labelledby="module-title">
      <div className="dashboard-welcome">
        <div>
          <h1 id="module-title">{page.title}</h1>
          <p>Peace Forum Information Management System</p>
        </div>
      </div>
      <div className="module-placeholder">
        <Icon aria-hidden="true" size={38} />
        <h2>This module is under development</h2>
        <p>{page.description}</p>
        <p className="module-placeholder-note">
          No module data or actions are available yet. No changes will be
          submitted from this page.
        </p>
        <Link className="module-action-link" href="/dashboard">
          Back to dashboard
        </Link>
      </div>
    </section>
  );
}