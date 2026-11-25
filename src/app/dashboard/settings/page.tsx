import { notFound, redirect } from "next/navigation";
import { CustomFieldManager } from "@/components/custom-field-manager";
import { getAppSession } from "@/lib/backend-api";

export default async function SettingsPage() {
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!session.user.permissions.includes("customfields:manage")) notFound();

  return <CustomFieldManager />;
}
