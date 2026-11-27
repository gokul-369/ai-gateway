import { redirect } from "next/navigation";
import { getAdminSessionFromCookies } from "@/lib/auth";
import AdminDashboard from "@/components/AdminDashboard";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await getAdminSessionFromCookies();
  if (!session) {
    redirect("/login");
  }

  return <AdminDashboard initialEmail={session.email} />;
}
