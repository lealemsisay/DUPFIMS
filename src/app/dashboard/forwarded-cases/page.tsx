import { notFound, redirect } from "next/navigation";
import { ForwardedCases } from "@/components/forwarded-cases";
import { getAppSession } from "@/lib/backend-api";
import { canAccessDashboardRoute } from "@/lib/module-access";

export default async function ForwardedCasesPage() {
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!canAccessDashboardRoute("forwarded-cases", session.user.permissions)) notFound();
  return <ForwardedCases />;
}
