import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { CustomerServiceDashboard } from "./_components/CustomerServiceDashboard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Support dashboard" };

export default async function DashboardPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  return <CustomerServiceDashboard />;
}
