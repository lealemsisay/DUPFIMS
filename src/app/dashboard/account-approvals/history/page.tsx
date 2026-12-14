import { notFound, redirect } from "next/navigation";
import { AccountApprovalWorkspace } from "@/components/account-approval-workspace";
import { getAppSession } from "@/lib/backend-api";
import { canAccessDashboardRoute } from "@/lib/module-access";

export default async function AccountApprovalHistoryPage() {
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!canAccessDashboardRoute("account-approvals", session.user.permissions)) {
    notFound();
  }

  const approverRole = session.user.roles.find(
    (role) =>
      role === "University President" ||
      role === "President's Office Chairman",
  ) as "University President" | "President's Office Chairman" | undefined;

  if (!approverRole || !session.user.permissions.includes("users:approve")) {
    notFound();
  }

  return (
    <AccountApprovalWorkspace approverRole={approverRole} section="history" />
  );
}
