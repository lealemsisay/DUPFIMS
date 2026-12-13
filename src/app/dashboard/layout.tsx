import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { getAppSession } from "@/lib/backend-api";

export default async function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await getAppSession();

  if (!session?.user.id) {
    redirect("/");
  }
  if (session.user.mustChangePassword) {
    redirect("/change-password");
  }
  if (session.user.customFieldsPending) {
    redirect("/complete-profile");
  }

  const photoUrl = session.user.hasPhoto
    ? `/api/profile/photo?v=${encodeURIComponent(session.user.photoUpdatedAt ?? "")}`
    : null;

  return (
    <DashboardShell
      userName={session.user.name ?? session.user.email ?? "University user"}
      userEmail={session.user.email ?? ""}
      permissions={session.user.permissions}
      photoUrl={photoUrl}
      roles={session.user.roles}
      userId={session.user.id}
      hasPhoto={session.user.hasPhoto}
      photoUpdatedAt={session.user.photoUpdatedAt}
    >
      {children}
    </DashboardShell>
  );
}
