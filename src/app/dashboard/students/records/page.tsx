import { notFound, redirect } from "next/navigation";
import { StudentManagement } from "@/components/student-management";
import { getAppSession } from "@/lib/backend-api";
import { canAccessDashboardRoute } from "@/lib/module-access";

export default async function StudentRecordsPage() {
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!canAccessDashboardRoute("students", session.user.permissions)) notFound();

  return (
    <StudentManagement
      canManage={session.user.permissions.includes("student:manage")}
      canImport={session.user.permissions.includes("student:import")}
      section="records"
    />
  );
}
