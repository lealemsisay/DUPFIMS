import { notFound, redirect } from "next/navigation";
import { CustomFieldManager } from "@/components/custom-field-manager";
import { getAppSession } from "@/lib/backend-api";
import { canAccessDashboardRoute } from "@/lib/module-access";

export default async function SettingsPage() {
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!canAccessDashboardRoute("settings", session.user.permissions)) notFound();

  return <CustomFieldManager />;
}
