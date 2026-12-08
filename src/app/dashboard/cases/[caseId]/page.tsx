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
  if (!canAccessDashboardRoute("cases", session.user.permissions)) notFound();

  const canManage = session.user.permissions.includes("case:manage");

  return <CasesDetail caseId={caseId} canManage={canManage} />;
}
