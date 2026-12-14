import { notFound, redirect } from "next/navigation";
import {
  UserManagement,
  type UserManagementSection,
} from "@/components/user-management";
import { getAppSession } from "@/lib/backend-api";
import { canAccessDashboardRoute } from "@/lib/module-access";

const peaceForumSections = new Set<UserManagementSection>([
  "approved-accounts",
  "pending-requests",
  "rejected-requests",
]);

export default async function UserManagementNestedPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (
    !canAccessDashboardRoute("users", session.user.permissions) ||
    !session.user.permissions.includes("users:manage")
  ) {
    notFound();
  }

  const managerRole = session.user.roles.find(
    (role) =>
      role === "System Administrator" ||
      role === "Peace Forum President" ||
      role === "University President",
  ) as
    | "System Administrator"
    | "Peace Forum President"
    | "University President"
    | undefined;

  if (!managerRole) notFound();

  if (
    managerRole === "Peace Forum President" &&
    peaceForumSections.has(section as UserManagementSection)
  ) {
    return (
      <UserManagement
        managerRole={managerRole}
        section={section as UserManagementSection}
      />
    );
  }

  if (managerRole === "System Administrator" && section === "positions") {
    return <UserManagement managerRole={managerRole} section="positions" />;
  }

  notFound();
}
