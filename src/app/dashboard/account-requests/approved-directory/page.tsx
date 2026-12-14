import { notFound, redirect } from "next/navigation";
import { AccountRequestWorkspace } from "@/components/account-request-workspace";
import { getAppSession } from "@/lib/backend-api";
import { canAccessDashboardRoute } from "@/lib/module-access";

export default async function ApprovedAccountDirectoryPage() {
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!canAccessDashboardRoute("account-requests", session.user.permissions)) {
    notFound();
  }

  return <AccountRequestWorkspace section="approved-directory" />;
}
