import { redirect, notFound } from "next/navigation";
import { getAppSession } from "@/lib/backend-api";
import { CasesDetail } from "@/components/cases-detail";
import { canAccessDashboardRoute } from "@/lib/module-access";

export default async function CaseDetailPage({
  params,
}: {
  params: Promise<{ caseId: string }>;
}) {
  const { caseId } = await params;
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  const canReadCases = canAccessDashboardRoute("cases", session.user.permissions);
  const canReadForwarded = session.user.permissions.includes("case:forwarded:read");
  if (!canReadCases && !canReadForwarded) notFound();

  const canManage = session.user.permissions.includes("case:manage");
  const isPeaceForumPresident = session.user.roles.includes("Peace Forum President");

  return (
    <CasesDetail
      caseId={caseId}
      canManage={canManage}
      canForward={canManage && isPeaceForumPresident}
      canDelete={canManage && isPeaceForumPresident}
    />
  );
}
