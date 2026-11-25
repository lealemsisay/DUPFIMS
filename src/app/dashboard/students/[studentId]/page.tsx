import { notFound, redirect } from "next/navigation";
import { StudentProfile } from "@/components/student-profile";
import { getAppSession } from "@/lib/backend-api";

export default async function StudentProfilePage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const { studentId } = await params;
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!session.user.permissions.includes("student:read")) notFound();

  return (
    <StudentProfile
      studentId={studentId}
      canManage={session.user.permissions.includes("student:manage")}
    />
  );
}
