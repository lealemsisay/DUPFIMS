import { redirect } from "next/navigation";
import { CustomFieldForm } from "@/components/custom-field-form";
import { getAppSession } from "@/lib/backend-api";

export default async function CompleteProfilePage() {
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (session.user.mustChangePassword) redirect("/change-password");
  if (!session.user.customFieldsPending) redirect("/dashboard");

  return <CustomFieldForm gate />;
}
