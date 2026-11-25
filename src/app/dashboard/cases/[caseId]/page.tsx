import { redirect, notFound } from "next/navigation";
import { getAppSession } from "@/lib/backend-api";
import { CasesDetail } from "@/components/cases-detail";

export default async function CaseDetailPage({
  params,
}: {
  params: Promise<{ caseId: string }>;
}) {
  const { caseId } = await params;
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!session.user.permissions.includes("case:read")) notFound();

  const canManage = session.user.permissions.includes("case:manage");

  return <CasesDetail caseId={caseId} canManage={canManage} />;
}
