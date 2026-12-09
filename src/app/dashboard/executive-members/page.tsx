import { notFound, redirect } from "next/navigation";
import { ExecutiveMembers } from "@/components/executive-members";
import { getAppSession } from "@/lib/backend-api";
import { isExecutiveMemberRole } from "@/lib/executive-roles";

export default async function ExecutiveMembersPage() {
  const session = await getAppSession();
  if (!session?.user.id) redirect("/");
  if (!session.user.roles.some((role) => isExecutiveMemberRole(role))) notFound();
  return <ExecutiveMembers />;
}
