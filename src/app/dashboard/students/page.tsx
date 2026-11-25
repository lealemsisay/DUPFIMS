import { notFound, redirect } from "next/navigation";
import { StudentManagement } from "@/components/student-management";
import { getAppSession } from "@/lib/backend-api";

export default async function StudentsPage() {
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!session.user.permissions.includes("student:read")) notFound();

  return (
    <StudentManagement
      canManage={session.user.permissions.includes("student:manage")}
      canImport={session.user.permissions.includes("student:import")}
    />
  );
}
